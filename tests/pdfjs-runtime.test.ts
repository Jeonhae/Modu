import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

type OwnPropertySnapshot = Map<PropertyKey, PropertyDescriptor>;

function snapshotOwnProperties(target: object): OwnPropertySnapshot {
    const snapshot: OwnPropertySnapshot = new Map();
    for (const key of Reflect.ownKeys(target)) {
        const descriptor = Object.getOwnPropertyDescriptor(target, key);
        if (descriptor) snapshot.set(key, descriptor);
    }
    return snapshot;
}

function descriptorsMatch(
    current: PropertyDescriptor | undefined,
    saved: PropertyDescriptor,
): boolean {
    return (
        current !== undefined &&
        current.configurable === saved.configurable &&
        current.enumerable === saved.enumerable &&
        current.writable === saved.writable &&
        Object.is(current.value, saved.value) &&
        current.get === saved.get &&
        current.set === saved.set
    );
}

function restoreOwnProperties(target: object, snapshot: OwnPropertySnapshot): void {
    for (const key of Reflect.ownKeys(target)) {
        if (snapshot.has(key)) continue;
        // Never remove runner-owned internals that may appear lazily.
        if (typeof key === "string" && key.startsWith("__vitest")) continue;
        Reflect.deleteProperty(target, key);
    }
    for (const [key, saved] of snapshot) {
        const current = Object.getOwnPropertyDescriptor(target, key);
        if (!descriptorsMatch(current, saved)) Object.defineProperty(target, key, saved);
    }
}

// Legacy PDF.js runs core-js polyfills on import, adding or replacing methods on
// several shared prototypes and globals beyond the builtins deleted here.
function snapshotCompatibilityGlobals() {
    const iteratorPrototype =
        typeof Iterator === "function" ? Iterator.prototype : undefined;
    return {
        globalThis: snapshotOwnProperties(globalThis),
        uint8ArrayPrototype: snapshotOwnProperties(Uint8Array.prototype),
        mapPrototype: snapshotOwnProperties(Map.prototype),
        weakMapPrototype: snapshotOwnProperties(WeakMap.prototype),
        math: snapshotOwnProperties(Math),
        iteratorPrototype: iteratorPrototype
            ? { target: iteratorPrototype, snapshot: snapshotOwnProperties(iteratorPrototype) }
            : undefined,
    };
}

function restoreCompatibilityGlobals(
    saved: ReturnType<typeof snapshotCompatibilityGlobals>,
): void {
    restoreOwnProperties(globalThis, saved.globalThis);
    restoreOwnProperties(Uint8Array.prototype, saved.uint8ArrayPrototype);
    restoreOwnProperties(Map.prototype, saved.mapPrototype);
    restoreOwnProperties(WeakMap.prototype, saved.weakMapPrototype);
    restoreOwnProperties(Math, saved.math);
    if (saved.iteratorPrototype) {
        restoreOwnProperties(saved.iteratorPrototype.target, saved.iteratorPrototype.snapshot);
    }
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
        expect(worker3).toBeInstanceOf(MockWorker);
        expect(worker3).not.toBe(worker1);
    });

    it("loads a fixture PDF when modern WebView2 builtins are missing", async () => {
        const savedGlobals = snapshotCompatibilityGlobals();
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
                expect(metadata.info).toBeTruthy();
            } finally {
                await task.destroy();
            }
        } finally {
            restoreCompatibilityGlobals(savedGlobals);
            vi.resetModules();
        }
    });
});

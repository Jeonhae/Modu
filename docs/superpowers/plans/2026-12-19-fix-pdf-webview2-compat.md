# PDF WebView2 Compatibility and Loading Fallback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore valid PDF opening on Windows WebView2 138.0.3351.95+, fix zero-length binary fallbacks and hanging range reads, classify PDF failures accurately, and make import/background PDF extraction failures observable without misreporting non-empty files as empty.

**Architecture:** Switch all runtime PDF.js value imports/worker/package resources to `pdfjs-dist/legacy/build/*` (same 6.5.438 release with core-js polyfills), normalize all Tauri raw binary IPC payloads (`ArrayBuffer | Uint8Array | number[]`) through one helper, propagate range-transport failures through a loading-task race, and classify failures in a pure module that produces a structured `PdfLoadError` consumed by `Reader.handlePdfError`.

**Tech Stack:** React 19, TypeScript (ES2020 lib), Vite 8, Zustand, Vitest (Node default; jsdom per-file when needed), Tauri 2, `pdfjs-dist@6.5.438`, PowerShell/Git Bash on Windows.

---

## Execution Prerequisites

Read before starting:

- `docs/superpowers/specs/2026-12-19-fix-pdf-webview2-compat-design.md`
- `openspec/changes/fix-pdf-webview2-compat/design.md`
- `openspec/changes/fix-pdf-webview2-compat/tasks.md`

The design/OpenSpec docs were committed on `main` as `def48fde`. Work in an isolated worktree/branch with its own target directory; never stage pre-existing unrelated dirty files. All commits use conventional messages, `git commit -s`, and end with:

```text
Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>
```

## Task 0: Prepare the isolated worktree

- [ ] **Step 1: Create the worktree and branch**

Use the native worktree tool (or `using-git-worktrees`) to create branch `fix-pdf-webview2-compat` from `main`. From the original `main` worktree this is equivalent to:

```powershell
git worktree add .worktrees/fix-pdf-webview2-compat -b fix-pdf-webview2-compat main
```

Move the session to the new worktree (`tools.opencode.session.move`) and run:

```powershell
git rev-parse --show-toplevel
git status --short
pnpm install --frozen-lockfile
```

Expected: top-level is the new worktree; `git status --short` is clean after install; `pnpm install` exits 0.

## Task 1: Shared binary payload normalizer and `toSerializablePdfData`

**Files:**
- Create: `src/core/lib/tauri-bytes.ts`
- Modify: `src/features/reader/engines/pdf/pdf-helpers.ts` (imports and `toSerializablePdfData` around lines 1-8 and 807-812)
- Test: `tests/pdf-binary-payload.test.ts`, `tests/tauri-bytes.test.ts`

- [ ] **Step 1: Write the failing `toSerializablePdfData` tests**

Create `tests/pdf-binary-payload.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { toSerializablePdfData } from "../src/features/reader/engines/pdf/pdf-helpers";

describe("toSerializablePdfData", () => {
    it("preserves bytes from a Tauri ArrayBuffer response", () => {
        const input = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
        const result = toSerializablePdfData(input as unknown as Uint8Array);
        expect([...result]).toEqual([0x25, 0x50, 0x44, 0x46]);
    });

    it("preserves bytes from an offset Uint8Array view", () => {
        const padded = new Uint8Array([9, 9, 1, 2, 3, 9]);
        const result = toSerializablePdfData(padded.subarray(2, 5));
        expect([...result]).toEqual([1, 2, 3]);
    });

    it("preserves bytes from a byte array response", () => {
        const result = toSerializablePdfData([1, 2, 3] as unknown as Uint8Array);
        expect([...result]).toEqual([1, 2, 3]);
    });
});
```

- [ ] **Step 2: Run the test and confirm the zero-length failure**

Run: `pnpm test tests/pdf-binary-payload.test.ts`

Expected: FAIL. The `ArrayBuffer` and byte-array cases produce an empty result because current `toSerializablePdfData` reads `.buffer` / `.byteOffset` as if the value were always `Uint8Array`.

- [ ] **Step 3: Create the shared normalizer**

Create `src/core/lib/tauri-bytes.ts`:

```ts
/** Raw binary payload returned by Tauri's `Response` IPC path or older bridges. */
export type TauriBinary = ArrayBuffer | Uint8Array | number[];

/** Normalize a raw native binary payload without changing its byte span. */
export function toUint8Array(value: TauriBinary): Uint8Array {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return new Uint8Array(value);
}
```

- [ ] **Step 4: Update `toSerializablePdfData` to use the normalizer**

In `src/features/reader/engines/pdf/pdf-helpers.ts`, add:

```ts
import { toUint8Array, type TauriBinary } from "../../../../core/lib/tauri-bytes";
```

Replace the existing `toSerializablePdfData` with:

```ts
export function toSerializablePdfData(data: TauriBinary): Uint8Array {
    const bytes = toUint8Array(data);
    if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes;
    if (!isWebKitBrowserEngine()) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return new Uint8Array(bytes);
}
```

- [ ] **Step 5: Add normalizer unit tests**

Create `tests/tauri-bytes.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { toUint8Array } from "../src/core/lib/tauri-bytes";

describe("toUint8Array", () => {
    it("wraps ArrayBuffer payloads zero-copy", () => {
        const input = new Uint8Array([1, 2, 3, 4]).buffer;
        const result = toUint8Array(input);
        expect(result.buffer).toBe(input);
        expect([...result]).toEqual([1, 2, 3, 4]);
    });

    it("preserves offset and length for Uint8Array views", () => {
        const padded = new Uint8Array([9, 9, 5, 6, 9]);
        const view = padded.subarray(2, 4);
        const result = toUint8Array(view);
        expect(result).toBe(view);
        expect(result.byteOffset).toBe(2);
        expect([...result]).toEqual([5, 6]);
    });

    it("copies byte arrays", () => {
        const result = toUint8Array([7, 8, 9]);
        expect([...result]).toEqual([7, 8, 9]);
    });
});
```

- [ ] **Step 6: Run the tests**

Run: `pnpm test tests/pdf-binary-payload.test.ts tests/tauri-bytes.test.ts`

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/core/lib/tauri-bytes.ts src/features/reader/engines/pdf/pdf-helpers.ts tests/pdf-binary-payload.test.ts tests/tauri-bytes.test.ts
git commit -s -m "fix(pdf): normalize Tauri binary PDF payloads" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 2: Range transport normalization and failure propagation

**Files:**
- Modify: `src/features/reader/engines/pdf/pdf-helpers.ts` (`TauriPdfRangeTransport` around lines 819-854)
- Test: `tests/pdf-range-transport.test.ts`

- [ ] **Step 1: Write the failing range transport tests**

Create `tests/pdf-range-transport.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { TauriPdfRangeTransport } from "../src/features/reader/engines/pdf/pdf-helpers";

describe("TauriPdfRangeTransport", () => {
    beforeEach(() => {
        mocks.invoke.mockReset();
    });

    it("forwards exact bytes from an ArrayBuffer range response", async () => {
        mocks.invoke.mockResolvedValue(new Uint8Array([4, 5, 6, 7]).buffer);
        const transport = new TauriPdfRangeTransport("/book.pdf", 100);
        const events: Array<{ begin: number; chunk: Uint8Array }> = [];
        transport.transportReady((event: { type: string; begin: number; chunk: Uint8Array }) => {
            if (event.type === "range") events.push({ begin: event.begin, chunk: event.chunk });
        });

        transport.requestDataRange(10, 14);

        await vi.waitFor(() => expect(events).toHaveLength(1));
        expect(events[0].begin).toBe(10);
        expect([...events[0].chunk]).toEqual([4, 5, 6, 7]);
    });

    it("rejects when a positive-length range returns zero bytes", async () => {
        mocks.invoke.mockResolvedValue(new ArrayBuffer(0));
        const transport = new TauriPdfRangeTransport("/book.pdf", 100);

        transport.requestDataRange(0, 10);

        await expect(transport.failed).rejects.toThrow("PDF range read returned no bytes");
    });

    it("rejects when the native range read fails", async () => {
        mocks.invoke.mockRejectedValue(new Error("disk error"));
        const transport = new TauriPdfRangeTransport("/book.pdf", 100);

        transport.requestDataRange(0, 10);

        await expect(transport.failed).rejects.toThrow("disk error");
    });
});
```

- [ ] **Step 2: Run the tests and confirm failure**

Run: `pnpm test tests/pdf-range-transport.test.ts`

Expected: FAIL. Current transport forwards a zero-length chunk for an `ArrayBuffer` and has no `failed` promise.

- [ ] **Step 3: Implement normalized chunks and a failure promise**

Replace `TauriPdfRangeTransport` in `src/features/reader/engines/pdf/pdf-helpers.ts` with:

```ts
export class TauriPdfRangeTransport extends pdfjsLib.PDFDataRangeTransport {
    private aborted = false;
    private loadedBytes = 0;
    private readonly path: string;
    private readonly failure: Promise<never>;
    private rejectFailure!: (reason?: unknown) => void;

    constructor(path: string, length: number) {
        super(length, null, false);
        this.path = path;
        this.failure = new Promise<never>((_, reject) => {
            this.rejectFailure = reject;
        });
        this.failure.catch(() => {});
        this.transportReady(() => {});
    }

    get failed(): Promise<never> {
        return this.failure;
    }

    override requestDataRange(begin: number, end: number): void {
        if (this.aborted) return;
        const safeBegin = Math.max(0, Math.floor(begin));
        const safeEnd = Math.max(safeBegin, Math.floor(end));
        const length = safeEnd - safeBegin;
        if (length <= 0) {
            this.onDataRange(safeBegin, new Uint8Array(0));
            return;
        }

        void invoke<TauriBinary>("read_pdf_range", { path: this.path, offset: safeBegin, length })
            .then((chunk) => {
                if (this.aborted) return;
                const normalizedChunk = toUint8Array(chunk);
                if (normalizedChunk.byteLength === 0) {
                    throw new Error(`PDF range read returned no bytes for offset ${safeBegin} length ${length}`);
                }
                this.loadedBytes = Math.min(
                    this.length,
                    Math.max(this.loadedBytes, safeBegin + normalizedChunk.byteLength),
                );
                this.onDataRange(safeBegin, normalizedChunk);
            })
            .catch((error) => {
                if (this.aborted) return;
                this.abort();
                this.rejectFailure(error);
            });
    }

    override abort(): void {
        if (this.aborted) return;
        this.aborted = true;
        super.abort();
    }
}
```

- [ ] **Step 4: Run the range tests**

Run: `pnpm test tests/pdf-range-transport.test.ts tests/native-range-file.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/features/reader/engines/pdf/pdf-helpers.ts tests/pdf-range-transport.test.ts
git commit -s -m "fix(pdf): reject failed and empty range transport reads" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 3: Switch runtime PDF.js imports to the legacy build

**Files:**
- Modify: `src/core/lib/pdfjs-runtime.ts:1-3,49`
- Modify: `src/features/reader/engines/pdfjs-engine.tsx:19`
- Modify: `src/features/reader/engines/pdf/pdf-helpers.ts:2`
- Modify: `src/features/reader/engines/pdf-page-labels.ts:10`
- Modify: `src/features/reader/engines/pdf/PdfPageCanvas.tsx:2`
- Modify: `vite.config.ts` (`optimizeDeps.include`)
- Test: `tests/pdfjs-runtime.test.ts`

- [ ] **Step 1: Write the failing old-runtime compatibility and worker guard test**

Replace `tests/pdfjs-runtime.test.ts` with:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
```

- [ ] **Step 2: Run the tests and confirm the modern-build failure**

Run: `pnpm test tests/pdfjs-runtime.test.ts`

Expected: FAIL. Worker URL still contains modern `build/pdf.worker.mjs`; fixture loading fails on missing latest built-ins in the modern build.

- [ ] **Step 3: Switch the runtime module and worker URL**

In `src/core/lib/pdfjs-runtime.ts`:

```ts
import pdfjsWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";

type PdfJsModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
```

Replace the dynamic import inside `getConfiguredPdfJs`:

```ts
configuredPdfJsModulePromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((module) => {
    configurePdfJsWorker(module);
    return module;
});
```

- [ ] **Step 4: Update every runtime value import**

Make these exact changes:

```ts
// src/features/reader/engines/pdfjs-engine.tsx
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
```

```ts
// src/features/reader/engines/pdf/pdf-helpers.ts
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
```

```ts
// src/features/reader/engines/pdf-page-labels.ts
import { PDFDateString } from "pdfjs-dist/legacy/build/pdf.mjs";
```

```ts
// src/features/reader/engines/pdf/PdfPageCanvas.tsx
import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist";
```

Keep other `import type { ... } from "pdfjs-dist"` declarations unchanged.

- [ ] **Step 5: Update Vite optimizeDeps**

In `vite.config.ts`, change:

```ts
include: [
    // Pre-bundle legacy PDF.js for WebView2 138+ compatibility
    "pdfjs-dist/legacy/build/pdf.mjs",
],
```

- [ ] **Step 6: Run compatibility tests, existing source-reading tests, and the early build**

Run:

```powershell
pnpm test tests/pdfjs-runtime.test.ts tests/pdf-page-labels.test.ts tests/pdf-initial-zoom.test.ts tests/pdf-rendering-smoothness.test.ts tests/pdf-scroll-retry.test.ts tests/reader-title-resolution.test.ts
pnpm build
```

Expected: tests PASS; build succeeds, legacy worker asset is emitted, startup bundle check succeeds. Inspect `dist/index.html` preload list: it must not include a PDF.js or reader chunk.

- [ ] **Step 7: Commit**

```powershell
git add src/core/lib/pdfjs-runtime.ts src/features/reader/engines/pdfjs-engine.tsx src/features/reader/engines/pdf/pdf-helpers.ts src/features/reader/engines/pdf-page-labels.ts src/features/reader/engines/pdf/PdfPageCanvas.tsx vite.config.ts tests/pdfjs-runtime.test.ts
git commit -s -m "fix(pdf): use legacy pdfjs build for WebView2 138 compatibility" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 4: Foliate wrapper consistency, packaged worker resources, and import audit

**Files:**
- Modify: `src/features/reader/foliate-js-runtime/pdf.js:1-3`
- Modify: `scripts/sync-foliate-js.sh` (mechanical PDF.js rewrites around lines 47-50)
- Modify: `scripts/patches/pdf-js-runtime.patch` (refresh via script)
- Modify: `src-tauri/tauri.conf.json:153-155`
- Create: `scripts/check-pdfjs-imports.mjs`
- Modify: `package.json` (`build` script)
- Test: manual audit/build/foliate checks

- [ ] **Step 1: Update the Foliate runtime wrapper and sync script**

In `src/features/reader/foliate-js-runtime/pdf.js`, change lines 1-3 to:

```js
const pdfjsPath = path => new URL("pdfjs-dist/legacy/build/" + path, import.meta.url).toString()

import 'pdfjs-dist/legacy/build/pdf.mjs'
const pdfjsLib = globalThis.pdfjsLib
```

In `scripts/sync-foliate-js.sh`, change the three `sed` rewrites in `build_pristine` to:

```bash
sed -i "s|await import('./vendor/pdfjs/pdf.mjs')|import('pdfjs-dist/legacy/build/pdf.mjs')|g" "$out/view.js" "$out/fixed-layout.js"
sed -i "s|import './vendor/pdfjs/pdf.mjs'|import 'pdfjs-dist/legacy/build/pdf.mjs'|g" "$out/pdf.js"
# String concat (not a template literal) so Vite's import-glob does not
# misread the path as a glob pattern.
sed -i 's|const pdfjsPath = path => new URL(`vendor/pdfjs/${path}`, import.meta.url).toString()|const pdfjsPath = path => new URL("pdfjs-dist/legacy/build/" + path, import.meta.url).toString()|' "$out/pdf.js"
```

- [ ] **Step 2: Refresh the runtime patch and verify reproducibility**

Run:

```bash
bash scripts/sync-foliate-js.sh --refresh-patches
pnpm foliate:check
```

Expected: `--refresh-patches` rewrites `scripts/patches/pdf-js-runtime.patch` if needed; `pnpm foliate:check` prints `foliate-js runtime matches submodule + patches`.

- [ ] **Step 3: Update packaged worker resource sources**

In `src-tauri/tauri.conf.json` change only the source keys (destinations stay unchanged):

```json
"../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs": "pdfjs/build/pdf.worker.mjs",
"../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs": "pdfjs/build/pdf.worker.min.mjs",
```

- [ ] **Step 4: Add the executable import audit and wire it into build**

Create `scripts/check-pdfjs-imports.mjs`:

```js
#!/usr/bin/env node
/**
 * Guard: runtime PDF.js value imports must use the legacy build so Windows
 * WebView2 138 retains the required polyfills. Type-only imports are allowed.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SRC = join(ROOT, "src");
const SKIP = ["features/reader/foliate-js/"];

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (/\.(?:ts|tsx|js)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
    }
    return out;
}

const offenders = [];
for (const abs of walk(SRC)) {
    const rel = relative(SRC, abs).split(sep).join("/");
    if (SKIP.some((prefix) => rel.startsWith(prefix))) continue;
    const lines = readFileSync(abs, "utf8").split("\n");
    lines.forEach((line, index) => {
        const text = line.trim();
        if (!text || text.startsWith("//") || text.startsWith("*") || text.startsWith("/*")) return;
        if (!/(?:from\s+["']pdfjs-dist["']|import\s*\(\s*["']pdfjs-dist["']\s*\)|import\s+["']pdfjs-dist["'])/.test(text)) return;
        if (/^(?:import|export)\s+type\b/.test(text)) return;
        if (/^import\s*\{\s*(?:type\s+[A-Za-z0-9_$]+\s*,?\s*)+\}\s*from/.test(text)) return;
        offenders.push(`${rel}:${index + 1}: ${text}`);
    });
}

if (offenders.length > 0) {
    console.error("[check-pdfjs-imports] bare pdfjs-dist runtime imports found:\n");
    for (const offender of offenders) console.error(`  ${offender}`);
    process.exit(1);
}
console.log("[check-pdfjs-imports] ok");
```

In `package.json`, update the `build` script to include the audit before the startup budget check:

```json
"build": "pnpm run typecheck && vite build && node scripts/verify-pdfjs-assets.mjs && node scripts/check-pdfjs-imports.mjs && node scripts/check-startup-bundle.mjs",
```

- [ ] **Step 5: Verify resources, audit, foliate check, and build**

Run:

```powershell
node -e "const fs=require('fs'); for (const f of ['pdf.worker.mjs','pdf.worker.min.mjs']) { if (!fs.existsSync('node_modules/pdfjs-dist/legacy/build/'+f)) process.exit(1); } console.log('pdf worker resources ok')"
node scripts/check-pdfjs-imports.mjs
pnpm foliate:check
pnpm build
```

Expected: `pdf worker resources ok`; `[check-pdfjs-imports] ok`; foliate check passes; build passes including startup budget.

- [ ] **Step 6: Commit**

```powershell
git add src/features/reader/foliate-js-runtime/pdf.js scripts/sync-foliate-js.sh scripts/patches/pdf-js-runtime.patch src-tauri/tauri.conf.json scripts/check-pdfjs-imports.mjs package.json
git commit -s -m "fix(pdf): align packaged and Foliate PDF.js entry points" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 5: Pure PDF failure classifier and structured `PdfLoadError`

**Files:**
- Create: `src/features/reader/engines/pdf/pdf-load-failure.ts`
- Test: `tests/pdf-load-fallback.test.ts`

- [ ] **Step 1: Create a typed stub module so tests fail on contract assertions**

Create `src/features/reader/engines/pdf/pdf-load-failure.ts`:

```ts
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

export function isPdfLoadError(_error: unknown): _error is PdfLoadError {
    return false;
}

export function summarizePdfStageFailures(_stages: readonly PdfLoadStageFailure[]): string {
    return "";
}

export function classifyPdfLoadFailure(_input: PdfLoadFailureInput): PdfLoadClassification {
    return { reason: "engine_failure", userMessage: "stub" };
}

export function isMissingPdfBookError(_error: unknown): boolean {
    return false;
}
```

- [ ] **Step 2: Write the failing classifier tests**

Create `tests/pdf-load-fallback.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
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

    it("preserves legacy MissingPDFException recognition", () => {
        const legacy = new Error("whatever");
        legacy.name = "MissingPDFException";
        expect(isMissingPdfBookError(legacy)).toBe(true);
        expect(isMissingPdfBookError(new Error("unrelated"))).toBe(false);
    });
});
```

- [ ] **Step 3: Run the tests and verify contract failures**

Run: `pnpm test tests/pdf-load-fallback.test.ts`

Expected: FAIL on classifier/type-guard/summary assertions (not a module-resolution error).

- [ ] **Step 4: Implement the real classifier module**

Replace the stub bodies in `src/features/reader/engines/pdf/pdf-load-failure.ts` with:

```ts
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
```

- [ ] **Step 5: Run the classifier tests**

Run: `pnpm test tests/pdf-load-fallback.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src/features/reader/engines/pdf/pdf-load-failure.ts tests/pdf-load-fallback.test.ts
git commit -s -m "fix(pdf): classify loading failures with structured reasons" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 6: Integrate binary normalization, range race, and structured failures into `PDFJsEngine`

**Files:**
- Modify: `src/features/reader/engines/pdfjs-engine.tsx` (imports, `loadPdf` effect around lines 823-1185)
- Test: existing `tests/pdf-load-fallback.test.ts`, `tests/pdf-initial-zoom.test.ts`, `tests/pdf-rendering-smoothness.test.ts`, `tests/pdf-scroll-retry.test.ts`, `tests/reader-title-resolution.test.ts`

- [ ] **Step 1: Add imports and a source-facts resolver**

Add to `src/features/reader/engines/pdfjs-engine.tsx`:

```ts
import { toUint8Array, type TauriBinary } from "../../../core/lib/tauri-bytes";
import { logWarn } from "../../../core/lib/debug";
import {
    classifyPdfLoadFailure,
    isPdfLoadError,
    PdfLoadError,
    summarizePdfStageFailures,
    type PdfLoadStageFailure,
    type PdfSourceFacts,
} from "./pdf/pdf-load-failure";
```

Add this module-level helper near the top of the file (for example just before `export const PDFJsEngine`):

```ts
function formatPdfError(error: unknown): string {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
```

- [ ] **Step 2: Route the early data-not-provided guard through structured reporting**

Replace the early guard inside `loadPdf` with:

```ts
if (requiresProvidedData && !pdfData) {
    const failure = classifyPdfLoadFailure({ stages: [], source: { kind: "none" } });
    const error = new PdfLoadError(failure.reason, failure.userMessage);
    void logWarn(`[PDF] load failed reason=${failure.reason} error=${formatPdfError(error)}`);
    setError(error.message);
    setIsInitialRenderStabilizing(false);
    setIsLoading(false);
    callbacksRef.current.onError?.(error);
    return;
}
```

- [ ] **Step 3: Track stage failures and the prefetched file size**

Immediately before the `try {` inside `loadPdf` add:

```ts
const stageFailures: PdfLoadStageFailure[] = [];
let prefetchedFileSize: number | undefined;
```

After `const prefetched = await prefetchPromise; if (cancelled) return;` add:

```ts
prefetchedFileSize = prefetched?.file_size_bytes;
```

Before the `try` add the resolver (it captures the effect-local values):

```ts
const resolveSourceFacts = async (): Promise<PdfSourceFacts> => {
    if (pdfData) return { kind: "memory", byteLength: pdfData.byteLength };
    if (prefetchedFileSize !== undefined) return { kind: "file", size: prefetchedFileSize };
    if (pdfPath && !isVirtualPath) {
        try {
            const size = await invoke<number>("read_pdf_file_size", { path: pdfPath });
            return { kind: "file", size };
        } catch {
            return { kind: "probe_failed" };
        }
    }
    return { kind: "none" };
};
```

- [ ] **Step 4: Replace the nested fallback chain with normalized bytes, range race, and stage capture**

Replace the `let pdf: PDFDocumentProxy;` block with:

```ts
let pdf: PDFDocumentProxy;
if (canUseDirectAssetUrl) {
    try {
        const directUrl = convertFileSrc(pdfPath);
        const task = pdfjsLib.getDocument({
            ...commonPdfOptions,
            url: directUrl,
            rangeChunkSize: preferredRangeChunkSize,
            disableAutoFetch: true,
            disableStream: true,
        });
        loadingTaskRef.current = task;
        pdf = await task.promise;
    } catch (urlLoadError) {
        stageFailures.push({ stage: "direct_asset", error: urlLoadError });
        try {
            const fileSize = await invoke<number>("read_pdf_file_size", { path: pdfPath });
            dataByteLength = fileSize;
            activeRangeTransport?.abort();
            const transport = new TauriPdfRangeTransport(pdfPath, fileSize);
            activeRangeTransport = transport;
            const task = pdfjsLib.getDocument({
                ...commonPdfOptions,
                range: transport,
                rangeChunkSize: preferredRangeChunkSize,
                disableStream: true,
                disableAutoFetch: true,
            });
            loadingTaskRef.current = task;
            try {
                pdf = await Promise.race([task.promise, transport.failed]);
            } catch (rangeTaskError) {
                transport.abort();
                try { await task.destroy(); } catch {}
                if (loadingTaskRef.current === task) loadingTaskRef.current = null;
                throw rangeTaskError;
            }
        } catch (rangeLoadError) {
            stageFailures.push({ stage: "native_range", error: rangeLoadError });
            try {
                const fallbackData = await invoke<TauriBinary>("read_pdf_file", { path: pdfPath });
                const fallbackBytes = toUint8Array(fallbackData);
                dataByteLength = fallbackBytes.byteLength;
                if (fallbackBytes.byteLength === 0) {
                    throw new Error("Native PDF file read returned zero bytes.");
                }
                const task = pdfjsLib.getDocument({
                    ...commonPdfOptions,
                    data: toSerializablePdfData(fallbackBytes),
                    disableAutoFetch: true,
                    disableStream: true,
                });
                loadingTaskRef.current = task;
                pdf = await task.promise;
            } catch (fileLoadError) {
                stageFailures.push({ stage: "native_file", error: fileLoadError });
                throw fileLoadError;
            }
        }
    }
} else {
    const task = pdfjsLib.getDocument({
        ...commonPdfOptions,
        data: toSerializablePdfData(pdfData as Uint8Array),
        disableAutoFetch: true,
        disableStream: true,
    });
    loadingTaskRef.current = task;
    pdf = await task.promise;
}
```

- [ ] **Step 5: Replace the outer catch with classification and stage diagnostics**

Replace the outer `catch (err)` block with:

```ts
} catch (err) {
    if (!cancelled) {
        const failure = isPdfLoadError(err)
            ? { reason: err.reason, userMessage: err.message }
            : classifyPdfLoadFailure({ stages: stageFailures, source: await resolveSourceFacts() });
        for (const stageFailure of stageFailures) {
            void logWarn(`[PDF] load stage failed stage=${stageFailure.stage} error=${formatPdfError(stageFailure.error)}`);
        }
        void logWarn(`[PDF] load failed reason=${failure.reason} ${summarizePdfStageFailures(stageFailures)}`);
        const pdfError = isPdfLoadError(err) ? err : new PdfLoadError(failure.reason, failure.userMessage, err);
        setError(pdfError.message);
        setIsInitialRenderStabilizing(false);
        if (loadingGraceTimerRef.current) { clearTimeout(loadingGraceTimerRef.current); loadingGraceTimerRef.current = null; }
        callbacksRef.current.onError?.(pdfError);
        setIsLoading(false);
    }
}
```

- [ ] **Step 6: Verify typecheck and affected tests**

Run:

```powershell
pnpm typecheck
pnpm test tests/pdf-load-fallback.test.ts tests/pdf-initial-zoom.test.ts tests/pdf-rendering-smoothness.test.ts tests/pdf-scroll-retry.test.ts tests/reader-title-resolution.test.ts
```

Expected: typecheck passes; tests pass.

- [ ] **Step 7: Commit**

```powershell
git add src/features/reader/engines/pdfjs-engine.tsx
git commit -s -m "fix(pdf): classify loader failures and race range transport errors" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 7: Use structured failure reasons in `Reader.handlePdfError`

**Files:**
- Modify: `src/features/reader/Reader.tsx` (imports and `handlePdfError` around lines 665-679)
- Test: `tests/pdf-load-fallback.test.ts`

- [ ] **Step 1: Add the missing-error helper tests**

Append to `tests/pdf-load-fallback.test.ts` inside the `stage aggregation and synced-book compatibility` describe block:

```ts
it("uses reason rather than wording for synced-book missing errors", () => {
    const missing = new PdfLoadError("missing_or_unreadable", "generic failure text");
    const engine = new PdfLoadError("engine_failure", "not found no such file MissingPDFException");
    expect(isMissingPdfBookError(missing)).toBe(true);
    expect(isMissingPdfBookError(engine)).toBe(false);
});
```

- [ ] **Step 2: Update `Reader.tsx`**

Add the import:

```ts
import { isMissingPdfBookError } from "./engines/pdf/pdf-load-failure";
```

Replace `handlePdfError` with:

```ts
const handlePdfError = useCallback((err: Error) => {
    const book = currentBookId ? getBook(currentBookId) : null;
    const isMissing = isMissingPdfBookError(err);
    if (book?.syncedWithoutFile && isMissing) {
        setLoadError('This book was synced from another device, but its file could not be downloaded. Try pairing with the source device or reopening later.');
        loadedBookIdRef.current = null;
        return;
    }
    setLoadError(err.message);
    loadedBookIdRef.current = null;
}, [currentBookId, getBook]);
```

- [ ] **Step 3: Run the tests and typecheck**

Run:

```powershell
pnpm typecheck
pnpm test tests/pdf-load-fallback.test.ts tests/reader-title-resolution.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit**

```powershell
git add src/features/reader/Reader.tsx tests/pdf-load-fallback.test.ts
git commit -s -m "fix(pdf): preserve synced-book missing state via structured reasons" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 8: Log PDF extraction failures instead of swallowing them

**Files:**
- Modify: `src/core/lib/cover-extractor.ts` (imports and PDF `catch (pdfError)` around line 569)
- Modify: `src/features/reader/engines/pdfjs-engine.tsx` (background metadata catch around line 1141)
- Modify: `src/features/reader/Reader.tsx` (background cover extraction catch around line 649)
- Test: `tests/pdf-extraction-diagnostics.test.ts`

- [ ] **Step 1: Write the extraction diagnostics test**

Create `tests/pdf-extraction-diagnostics.test.ts`:

```ts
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
        await vi.waitFor(() => expect(mocks.logWarn).toHaveBeenCalled());
        const entry = mocks.logWarn.mock.calls[0][0] as string;
        expect(entry).toContain("[PDF] extraction failed");
        expect(entry).toContain("128");
        expect(entry).toContain("missing API");
    });
});
```

- [ ] **Step 2: Run the test and confirm it fails**

Run: `pnpm test tests/pdf-extraction-diagnostics.test.ts`

Expected: FAIL because `cover-extractor.ts` catches `pdfError` without logging.

- [ ] **Step 3: Add logging to `cover-extractor.ts`**

Add the import:

```ts
import { logWarn } from './debug';
```

In the PDF `catch (pdfError)` block, before setting fallback title, add:

```ts
void logWarn(`[PDF] extraction failed size=${data.byteLength} error=${pdfError instanceof Error ? `${pdfError.name}: ${pdfError.message}` : String(pdfError)}`);
```

- [ ] **Step 4: Add logging to the engine background metadata path**

In `src/features/reader/engines/pdfjs-engine.tsx`, replace:

```ts
} catch (metadataError) {  }
```

with:

```ts
} catch (metadataError) {
    void logWarn(`[PDF] metadata extraction failed size=${dataByteLength ?? "unknown"} error=${formatPdfError(metadataError)}`);
}
```

- [ ] **Step 5: Add logging to Reader background cover extraction**

In `src/features/reader/Reader.tsx`, add:

```ts
import { logWarn } from "../../core/lib/debug";
```

In `extractBookCover`, declare `let loadedByteLength: number | undefined;` before `try {`. After `if (!data) return;`, add `loadedByteLength = data.byteLength;`. Replace the empty catch:

```ts
} catch (error) {
}
```

with:

```ts
} catch (error) {
    void logWarn(`[PDF] cover extraction failed size=${loadedByteLength ?? "unknown"} error=${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
}
```

- [ ] **Step 6: Run diagnostics and related tests**

Run:

```powershell
pnpm typecheck
pnpm test tests/pdf-extraction-diagnostics.test.ts tests/fallback-cover.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/core/lib/cover-extractor.ts src/features/reader/engines/pdfjs-engine.tsx src/features/reader/Reader.tsx tests/pdf-extraction-diagnostics.test.ts
git commit -s -m "fix(pdf): log PDF metadata and cover extraction failures" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 9: Update documentation and changelog

**Files:**
- Modify: `docs/reader.md` (PDF Rendering & Memory Architecture section)
- Modify: `docs/modules.md` (Reader / PDF Engine paragraph)
- Modify: `CHANGELOG.md` (`[Unreleased]` → `### Fixed`)

- [ ] **Step 1: Update `docs/reader.md`**

Add this paragraph immediately after the PDF architecture code block and the introductory paragraph in `## PDF Rendering & Memory Architecture`:

```markdown
**Runtime compatibility and failure diagnostics:** PDF.js is loaded from the `legacy` build (`pdfjs-dist/legacy/build/*`) for both the main module and worker so the installed Windows WebView2 138.0.3351.95+ runtime has the required JavaScript polyfills; all runtime value imports and the worker URL must use the legacy build, enforced by `node scripts/check-pdfjs-imports.mjs` in `pnpm build`. Opening a PDF tries the direct asset URL, then normalized native byte ranges, then a normalized whole-file fallback; Tauri `ArrayBuffer` responses preserve exact bytes, range failures reject promptly via the loading-task race, and failures classify into `empty`, `missing_or_unreadable`, `engine_failure`, or `data_not_provided` with stage diagnostics. Import-time and background PDF metadata/cover extraction failures are logged. CBR cover extraction, `%PDF-` header pre-validation, and the Foliate PDF wrapper's pre-existing resource/CSS paths remain out of scope; the Foliate wrapper uses legacy paths for import/path consistency only and is not the library PDF-open path.
```

- [ ] **Step 2: Update `docs/modules.md`**

Locate the existing `**PDF Engine**: Uses strict on-demand range reading, worker destruction on unmount via `loadingTask.destroy()`, immediate canvas deallocation (`width = 0; height = 0`), and per-book `PdfViewState` persistence.` sentence inside the **Reader** paragraph and replace it with:

```text
**PDF Engine**: Uses the `pdfjs-dist/legacy/build/*` module and worker for WebView2 138+ compatibility, strict on-demand range reading, `src/core/lib/tauri-bytes.ts` normalization of Tauri `ArrayBuffer`/`Uint8Array`/`number[]` payloads, `src/features/reader/engines/pdf/pdf-load-failure.ts` classification with structured `PdfLoadError` reasons, worker destruction on unmount via `loadingTask.destroy()`, immediate canvas deallocation (`width = 0; height = 0`), and per-book `PdfViewState` persistence; `scripts/check-pdfjs-imports.mjs` guards against bare `pdfjs-dist` runtime value imports.
```

- [ ] **Step 3: Update `CHANGELOG.md`**

Add this bullet under `## [Unreleased]` → `### Fixed` (after the Reader Scroll-mode scrollbar rail bullet):

```markdown
- **PDF opening on WebView2 138 and loading fallbacks** — PDF.js now uses the `pdfjs-dist` legacy compatibility build for the main module, worker, packaged worker resource sources, and Foliate wrapper import paths so Windows WebView2 138.0.3351.95+ supplies the required polyfills; Tauri `ArrayBuffer` binary responses are normalized for whole-file, byte-range, and PDF data paths (fixing zero-length fallbacks and hanging range reads); loading failures classify into `empty`, `missing_or_unreadable`, `engine_failure`, and `data_not_provided` with structured `PdfLoadError` reasons preserving `syncedWithoutFile` behavior; PDF import/background metadata and cover extraction failures are logged. CBR cover extraction and `%PDF-` pre-validation remain out of scope.
```

- [ ] **Step 4: Verify documentation**

Run:

```powershell
rg -n "legacy|missing_or_unreadable|data_not_provided|check-pdfjs-imports" docs/reader.md docs/modules.md CHANGELOG.md
```

Expected: all three files contain the new compatibility/failure/audit references; no header-validation claim is added.

- [ ] **Step 5: Commit**

```powershell
git add docs/reader.md docs/modules.md CHANGELOG.md
git commit -s -m "docs(pdf): document WebView2 PDF compatibility and fallback diagnostics" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 10: Integration verification and Windows WebView2 smoke

**Files:** none (verification only; fix commits if failures appear)

- [ ] **Step 1: Run the full gates with the fresh-checkout ordering**

Run:

```powershell
pnpm build
pnpm gates
```

Expected: `pnpm build` passes typecheck/Vite/pdfjs asset verification/import audit/startup budget; `pnpm gates` passes cargo fmt/clippy/tests, frozen-lockfile, typecheck, design rules, full Vitest suite, foliate check, and build. Record every result. Explicitly mark Linux e2e and Android clippy as not run on Windows rather than claiming they passed.

- [ ] **Step 2: Run the real Windows WebView2 138.0.3351.95 dev smoke**

Start:

```powershell
pnpm dev:tauri
```

Verify and record:

1. Import or open a valid multi-page PDF (the reported `11.pdf` / equivalent fixture); page count is correct, page 1 renders, embedded metadata and cover extraction succeed, and no `The PDF file is empty, i.e. its size is zero bytes.` error appears.
2. Reopen the previously imported failing book record (fallback cover/filename metadata) and verify its cover/title is retried and recovered (or record the exact manual re-extract path if the title policy keeps the current title).
3. Verify a missing/unreadable PDF shows the missing/unreadable message and a non-empty engine failure shows an engine/loading message; verify a synced-without-file book with a missing file still shows the synced "could not be downloaded" message; inspect `modu.log` for stage diagnostics without book content.

- [ ] **Step 3: Verify the built/app packaging path**

Run:

```powershell
pnpm build
```

Confirm the build contains the legacy worker asset and `src-tauri/tauri.conf.json` points packaged worker resources at `pdfjs-dist/legacy/build/*`. If `pnpm tauri build` is attempted, record the result or the exact local setup/signing blocker without claiming it passed.

- [ ] **Step 4: Commit any gate/smoke fixes**

If verification reveals defects, fix them in focused commits using conventional messages, `git commit -s`, and the `Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>` trailer. Do not merge to `main` or remove the worktree/branch without explicit maintainer confirmation.

## Workflow follow-up

- Archive the OpenSpec change after implementation, review, and gates pass.
- Merge back to `main` and remove the worktree/branch only after explicit maintainer approval.

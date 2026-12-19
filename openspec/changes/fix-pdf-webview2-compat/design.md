# Design

## Context

See `proposal.md` for motivation. Current constraints that shape the approach:

- The verified target platform for this fork is Windows; the installed Windows WebView2 runtime is 138.0.3351.95 and is the minimum supported runtime baseline for this change. `pdfjs-dist` 6.5.438's modern build uses `Uint8Array.prototype.toHex` (Chrome/Edge 140+) and `Map`/`WeakMap.prototype.getOrInsertComputed` (Chrome/Edge 145+). The same package ships a 6.5.438 `legacy/` build with core-js polyfills for these APIs; existing PDF tests already import `pdfjs-dist/legacy/build/pdf.mjs`.
- PDF.js runtime value imports are spread across `src/core/lib/pdfjs-runtime.ts` (dynamic import and worker URL), `src/features/reader/engines/pdfjs-engine.tsx`, `src/features/reader/engines/pdf/pdf-helpers.ts`, `src/features/reader/engines/pdf-page-labels.ts`, `src/features/reader/engines/pdf/PdfPageCanvas.tsx`, and `src/features/reader/foliate-js-runtime/pdf.js`. `src-tauri/tauri.conf.json` also maps modern PDF.js worker files into packaged resources even though no current code references those destination paths.
- Tauri raw `Response` IPC payloads reach JavaScript as `ArrayBuffer`. Existing helpers (`cbr.ts`, `native-range-file.ts`, `tauri-epub-bridge.ts`) normalize `ArrayBuffer | Uint8Array | number[]`; the PDF engine's `toSerializablePdfData`, `TauriPdfRangeTransport`, and whole-file fallback do not.
- The PDF open chain currently catches direct asset URL → native range → native whole file; each catch discards the previous error, and the final zero-length conversion produces pdf.js's misleading empty-file exception.
- Rust `AppError` serializes to JavaScript as a plain message string (`src-tauri/src/error.rs`); `errorKind()` (`src/core/lib/error-kind.ts`) only recovers kinds from structured objects or SQLite-prefixed messages. Failure classification therefore cannot depend on reading the kind or wording of native PDF file errors in JavaScript.
- `Reader.tsx` currently decides the `syncedWithoutFile` missing-file message from `kind`, `MissingPDFException`, or message-text checks. A newly classified PDF error must carry a structured reason so that branch does not regress or depend on new message wording.
- PDF.js and its worker are lazy-loaded, so switching build form affects reader chunk size but not the 700 kB startup budget.

## Goals / Non-Goals

**Goals:**
- Load and render PDFs with the existing pdf.js 6.5.438 feature set on Windows WebView2 138.0.3351.95 and newer.
- Preserve exact byte lengths and offsets for native PDF binary payloads and make range failures settle promptly.
- Keep the three-stage loading fallback while preserving stage errors and surfacing accurate messages based on native file-state facts.
- Carry a structured failure reason to the reader to preserve synced-book missing-file behavior without new message-text matching.
- Log PDF import metadata/cover extraction failures instead of swallowing them.
- Add deterministic failing-first tests for old-runtime compatibility (including worker configuration), binary IPC handling, range failures, and failure classification.

**Non-Goals:**
- Do not replace PDF.js with a native engine or change PDF rendering/layout/annotation behavior.
- Do not change asset protocol scope, CSP, persistence, sync protocol, or backup formats.
- Do not validate `%PDF-` headers before opening in this change; PDF.js reports malformed documents as engine failures. Header pre-validation may be a separate change.
- Do not claim acceptance on inherited Linux/Android runtimes; the legacy build remains compatible with them, but this fork's verified target is Windows.
- Do not fix CBR cover extraction in this change: it shares the raw IPC type issue but also has source-path plumbing problems in its callers; handle it in a separate change.
- Do not fix the pre-existing missing `text_layer_builder.css` / `annotation_layer_builder.css` paths or runtime resource resolution in the Foliate PDF wrapper. The wrapper's legacy-path update is import/path consistency only and is not part of the library PDF-open acceptance path (library PDFs use `PDFJsEngine`).
- Do not broaden `handlePdfError` beyond consuming the new structured failure reason (preserving existing checks for other error sources); remove the need for message-text matching on this new classified path only.
- Do not add app-wide polyfills outside the PDF runtime; the legacy build already ships its own worker polyfills.

## Decisions

### 1. Use the `pdfjs-dist` legacy build for every PDF.js runtime value import and packaged worker resource

**Decision:** Route all PDF.js runtime value imports and the worker URL to `pdfjs-dist/legacy/build/*` while keeping type-only imports from `pdfjs-dist`.

**Why:** It is the same 6.5.438 release, includes the required polyfills in both main thread and worker, and is the official pdf.js compatibility path for older environments.

**Implementation shape:**
- `src/core/lib/pdfjs-runtime.ts` becomes the single owner of the worker URL and dynamic module loader, importing `pdfjs-dist/legacy/build/pdf.worker.mjs?url` and `pdfjs-dist/legacy/build/pdf.mjs`.
- Update direct runtime value imports in `pdfjs-engine.tsx`, `pdf-helpers.ts`, `pdf-page-labels.ts`, and `PdfPageCanvas.tsx` to the legacy paths (or re-export from `pdfjs-runtime.ts`) so no modern-build instance is loaded alongside the legacy one.
- Update `vite.config.ts` `optimizeDeps.include` for the legacy entry; keep PDF.js asset copying unchanged because cmaps/fonts/wasm/iccs live outside `build/`.
- In `src/features/reader/foliate-js-runtime/pdf.js`, make the minimal change to point `pdfjsPath` and the module import at the legacy build. Update the mechanical rewrites in `scripts/sync-foliate-js.sh` to emit the legacy paths, then refresh `scripts/patches/pdf-js-runtime.patch` with `bash scripts/sync-foliate-js.sh --refresh-patches` and verify `pnpm foliate:check`.
- Update `src-tauri/tauri.conf.json` bundle resource source mappings for `pdf.worker.mjs` / `pdf.worker.min.mjs` from `pdfjs-dist/build/` to `pdfjs-dist/legacy/build/`; keep destination paths unchanged and verify the listed source files exist plus packaging configuration.
- Verify the legacy worker/optimizeDeps wiring with `pnpm build` in the runtime switch task as well as in final gates, so Vite bundling issues are not deferred to the end.

**Alternatives considered:**
- Downgrading to `pdfjs-dist` 6.4.299: dependency rollback, unverified API baseline, loses fixes; only a stopgap.
- Requiring WebView2 ≥145: ignores offline/managed devices and still leaves IPC conversion bugs.
- Writing app-level polyfills: worker runs separately and would need its own injection; legacy build already handles both.

### 2. Normalize native binary payloads at one boundary helper

**Decision:** Add a shared helper (for example `src/core/lib/tauri-bytes.ts`) accepting `ArrayBuffer | Uint8Array | number[]` and returning a `Uint8Array` view/copy with the exact byte span.

**Why:** This is the existing convention in `cbr.ts`, `native-range-file.ts`, and `tauri-epub-bridge.ts`; centralizing it prevents new raw-IPC callers from repeating the assumption that payloads are `Uint8Array`.

**Implementation shape:**
- `toSerializablePdfData` accepts the union, normalizes to bytes, keeps zero-copy views where safe, and retains the WebKit copy behavior for structured-clone/transfer safety.
- Whole-file fallback types `invoke` as the union, normalizes it, and rejects an empty result with a staged error before calling `getDocument`.
- `TauriPdfRangeTransport` normalizes each `read_pdf_range` result; a positive-length request returning zero bytes is treated as a range failure rather than forwarding an empty chunk.
- CBR cover extraction is deliberately left out of this change; the shared helper remains available for its follow-up.

### 3. Make range failures terminate promptly and propagate to the engine

**Decision:** Expose a failure signal from the range transport to the engine and race it with the PDF loading task; on failure, destroy the task/transport and proceed to the next fallback.

**Why:** `PDFDataRangeTransport` has no public error callback. A rejected range read or empty chunk currently can leave the PDF loading promise pending forever, so the fallback chain never advances.

**Implementation shape:**
- Transport tracks a failure promise (or error callback) in addition to `abort()`.
- Engine races `task.promise` against the transport failure, cleans up the task without leaving unhandled rejections, and records the stage error.
- Add unit tests with mocked `read_pdf_range` returning `ArrayBuffer`, returning zero bytes for a positive request, and rejecting; each range attempt must settle promptly.

### 4. Classify failures in a pure module and carry a structured reason

**Decision:** Preserve each fallback stage's error, classify from native file-state facts and stage context in a pure module, and carry a structured failure reason to the reader rather than matching error-message strings or depending on an unavailable `AppError.kind`.

**Why:** Repository rules forbid branching on message text; Rust `AppError` reaches JavaScript as a plain message string, and `errorKind()` does not classify native PDF file-probe errors. A pure classifier is deterministic, testable, and avoids embedding decision logic in the React engine. The reader's synced-book missing-file branch needs an explicit structured reason so its behavior does not depend on wording.

**Implementation shape:**
- Add a pure module at `src/features/reader/engines/pdf/pdf-load-failure.ts` exporting:
  - `PdfLoadFailureReason = "empty" | "missing_or_unreadable" | "engine_failure" | "data_not_provided"`.
  - `PdfLoadStageFailure = { stage: "direct_asset" | "native_range" | "native_file"; error: unknown }`.
  - A source-facts input covering in-memory `{ kind: "memory"; byteLength: number }`, file-backed `{ kind: "file"; size?: number }`, `{ kind: "probe_failed" }`, and `{ kind: "none" }` (virtual/no-path missing provided data).
  - A classify function returning `{ reason, userMessage }`, using only those facts and stage list (no error-message inspection).
  - `PdfLoadError extends Error` with `readonly reason: PdfLoadFailureReason` and an explicit `readonly cause?: unknown` field (assigned in the constructor; do not rely on ES2022 `ErrorOptions`/`Error.cause` lib types because `tsconfig.json` targets `lib: ["ES2020", "DOM", "DOM.Iterable"]`). Constructed as `new PdfLoadError(reason, userMessage, cause?)`: `message` is `userMessage` (so both PDFReader's inline error and Reader's full-screen error show it) and `cause` retains the original stage error for logs/debugging.
  - `isPdfLoadError(error: unknown): error is PdfLoadError`, so `Reader.tsx` reads the reason through a type guard instead of scattered `as any` property access.
- Determine source facts in this order:
  - In-memory `pdfData`: use its `byteLength` (zero vs non-zero).
  - File-backed `pdfPath` where `prefetch_pdf_structure` already succeeded: use `file_size_bytes`.
  - Otherwise on total failure call native `read_pdf_file_size(pdfPath)`: success `> 0` means engine/loading failure; success `=== 0` means truly empty; rejection means missing or unreadable.
- Engine throws (or reports) a `PdfLoadError` carrying `reason` while preserving the stage details for diagnostics; log `{ stage, error }` entries via `src/core/lib/debug.ts` without book contents. `PdfLoadError` is the single error contract for both staged fallback failures and the early `data_not_provided` guard.
- User-facing categories:
  - Confirmed non-zero size and all stages failed → `engine_failure`: report a PDF engine/loading failure rather than the zero-byte message.
  - Confirmed zero size → `empty`: report that the file is empty.
  - Size probe rejected or path unavailable → `missing_or_unreadable`: report that the file is missing or unreadable.
  - No path and no data → `data_not_provided`: preserve the existing data-not-provided prompt.
- Route the engine's early "PDF data was not provided" guard through the same structured error reporting/diagnostic log path (calling the error callback with a `PdfLoadError` carrying `reason: "data_not_provided"`) instead of only setting local component error state.
- Update `Reader.tsx` `handlePdfError` to read the reason through `isPdfLoadError(err)` / `err.reason` (treating `missing_or_unreadable` as missing for `syncedWithoutFile`) before existing compatibility checks; do not add message-text matching to this classified path or use ad hoc `as any` property access.
- Keep `%PDF-` header validation out of scope.

### 5. Test compatibility against a simulated old webview runtime and guard the worker entry

**Decision:** Add failing-first unit tests that simulate missing new built-ins before importing the app's PDF runtime, guard that the configured worker entry is the legacy build, and add binary-normalization/range/diagnostic/classifier tests plus a real PDF fixture check.

**Why:** Standard jsdom/Node tests run in the same environment as the app tests and would not expose a runtime baseline regression or the Chromium-specific `ArrayBuffer` branch. In Node/Vitest, PDF.js's fake worker runs in the same realm as the main thread, so legacy main-thread polyfills can mask a modern worker configuration; the worker entry must be checked separately.

**Implementation shape:**
- Compatibility test dynamically imports the app runtime after removing/undefining `Uint8Array.prototype.toHex`, `Map.prototype.getOrInsertComputed`, and related APIs with `vi.resetModules()`, then restores globals in `finally`; verify fixture PDF metadata/page/operator-list and all runtime value-import modules (`pdf-helpers`, `pdf-page-labels`, `PdfPageCanvas`, `pdfjs-engine` paths that can be exercised in Node/Vitest) succeed without the modern built-ins. Confirm the test fails against the current modern build before switching.
- Add an executable import audit (e.g. `rg` or a guard script) that fails if `src` contains a non-type runtime value import from the bare `pdfjs-dist` package instead of `pdfjs-dist/legacy/build/*` (excluding the vendored `foliate-js` submodule).
- Worker guard asserts the app-configured worker URL/module is the legacy worker (or otherwise verifies a separate-realm worker bundle contains the polyfills); same-realm fake-worker success alone is not accepted as worker coverage.
- Binary tests cover `ArrayBuffer`, offset `Uint8Array`, and `number[]` inputs and assert exact byte identity for whole-file and range paths, including zero-byte rejection for positive range requests.
- Classifier tests cover all structured reasons, `PdfLoadError` construction/type-guard behavior (`message === userMessage`, `reason`, `cause` preserved), and prove changing an error's message does not change the classification.
- Keep source-reading tests in `tests/pdf-initial-zoom.test.ts`, `tests/pdf-rendering-smoothness.test.ts`, `tests/pdf-scroll-retry.test.ts`, and `tests/reader-title-resolution.test.ts` passing; migrate only per repository rules without weakening assertions.
- Add a Windows WebView2 138 manual/e2e verification step covering both `pnpm dev:tauri` and the built app, plus recovery of an already-imported book whose fallback cover/filename title predates the fix.

## Risks / Trade-offs

- **Legacy build size** → lazy reader/worker chunks grow by roughly 200 KB uncompressed each; verify `pnpm build` and the 700 kB startup budget remain clean, including an early build check in the runtime task.
- **Duplicate PDF.js module instances** → a missed value import keeps loading the modern build, or creates separate `GlobalWorkerOptions` state; mitigate with a repository-wide import audit and a compatibility test that exercises `TextLayer`/`PDFDateString` as well as `getDocument` and the legacy worker guard.
- **Legacy polyfills touch global prototypes** → polyfills run when the PDF module loads; this is contained to the lazy PDF runtime and resolves the missing-API crash.
- **Vite dev prebundling / worker URL resolution** → verify both `pnpm dev:tauri` and `pnpm build`; adjust `optimizeDeps.include` and the worker `?url` import together.
- **Packaged worker resource mappings** → `src-tauri/tauri.conf.json` source paths change; verify the source files exist, keep destination paths stable, and verify packaging in integration checks.
- **Foliate runtime patch churn** → `foliate-js-runtime/pdf.js` and the sync script change together; `pnpm foliate:check` must reproduce the runtime from submodule + patches. Its missing CSS paths, runtime-relative resource resolution, and built-app behavior are pre-existing and left untouched; this update is import/path consistency only and must not be claimed as a verified Foliate-PDF fix or part of the library PDF-open acceptance path.
- **Range race cleanup** → destroying a loading task while aborting a transport can reject with AbortException; ensure the stage error keeps the real cause and no unhandled rejection leaks.
- **Failure classification without typed kinds** → if `read_pdf_file_size` fails for any reason it is reported as missing/unreadable; this avoids message parsing and is acceptable until a structured native error contract is introduced.
- **Synced-book error mapping** → `handlePdfError` must consume the structured failure reason so `syncedWithoutFile` keeps its missing-file message; cover this with a dedicated test using a classified error whose message has no legacy wording.
- **No `%PDF-` header pre-check** → malformed non-empty PDFs are reported as engine/loading failures by PDF.js; adding a separate header preflight is deferred.
- **Existing books with fallback metadata/cover** → no data migration is required; opening the book with the fixed engine lets existing cover extraction retry and title rules replace the filename fallback. Verify this recovery path.
- **Whole-file fallback memory** → the existing whole-file fallback still loads the file into memory as a last resort; this change only makes it byte-correct and keeps direct/range paths as the normal route.

## Migration Plan

- No persisted or synced format changes; no migration script. Deploy as one frontend/build change.
- Verify on WebView2 138.0.3351.95 in `pnpm dev:tauri`: import/open a valid multi-page PDF with embedded metadata and confirm title/cover and page rendering.
- Open the previously imported failing book record and verify its fallback cover/filename metadata is retried and recovered (or record what manual re-extraction path is needed).
- Verify built app/packaged worker resources include the legacy worker mapping.
- Rollback is a normal code revert; no data was transformed, and any recovered metadata/cover remains valid.

## Open Questions

None.

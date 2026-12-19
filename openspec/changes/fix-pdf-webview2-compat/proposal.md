# Proposal

## Why

Valid PDFs can be imported into the library but fail to open with the misleading error `The PDF file is empty, i.e. its size is zero bytes.` On the supported Windows WebView2 138.0.3351.95 runtime, the current non-legacy `pdfjs-dist` 6.5 build depends on JavaScript built-ins unavailable in that runtime, while the PDF fallback path also converts Tauri's `ArrayBuffer` binary responses into zero-length `Uint8Array` data. The same failure silently degrades import-time PDF metadata and cover extraction to a fallback cover and filename title.

## What Changes

- Switch every runtime PDF.js value import, the PDF worker URL, and the packaged worker resource mapping to `pdfjs-dist/legacy/build/*`, which ships the same 6.5.438 release with core-js polyfills for older WebView runtimes. Include the Foliate PDF runtime wrapper, its sync-script rewrite paths, and refreshed runtime patches for import/path consistency only (library PDFs are served by the main PDF reader, not this wrapper).
- Normalize Tauri raw binary IPC responses (`ArrayBuffer | Uint8Array | number[]`) before handing data to PDF.js, fixing whole-file PDF reads and byte-range reads / `TauriPdfRangeTransport`.
- Keep the direct asset URL, range transport, and whole-file fallback chain, preserve and log each stage's failure, and classify failures with a pure classifier from native file-size and missing/unreadable facts plus stage context rather than error-message wording. Carry a structured failure reason to the reader so `syncedWithoutFile` and missing-file UX keep working without new text matching; never report a runtime or transport failure as a zero-byte PDF when the source file has non-zero size.
- Log import-time PDF metadata/cover extraction failures and report empty, missing/unreadable, and engine-loading failures accurately.
- Add failing-first unit and fixture coverage for old-runtime compatibility (including a worker-module guard), `ArrayBuffer` IPC responses, range failures, structured failure classification, and diagnostics; update `docs/reader.md`, `docs/modules.md`, and `CHANGELOG.md`.
- Leave CBR cover extraction (which shares the raw IPC type issue but also has separate source-path plumbing problems) to a separate change.

## Capabilities

### New Capabilities

- `pdf-reader`: PDF document loading on the supported Windows WebView2 138.0.3351.95+ runtime baseline, binary IPC normalization for PDF data, range-failure handling, fallback-chain error classification/reporting, and PDF metadata/cover extraction diagnostics.

### Modified Capabilities

None.

## Impact

- Frontend: `src/core/lib/pdfjs-runtime.ts`, `src/features/reader/engines/pdfjs-engine.tsx`, `src/features/reader/engines/pdf/pdf-helpers.ts`, `src/features/reader/engines/pdf-page-labels.ts`, `src/features/reader/engines/pdf/PdfPageCanvas.tsx`, a shared Tauri binary-response helper, a pure PDF failure-classifier module, and `Reader.tsx`'s `handlePdfError` structured-reason integration; `src/core/lib/cover-extractor.ts` logging for PDF extraction diagnostics.
- Runtime wrapper and patches: `src/features/reader/foliate-js-runtime/pdf.js`, `scripts/sync-foliate-js.sh`, and `scripts/patches/pdf-js-runtime.patch` for import/path consistency only; this wrapper is not in the PDF-open acceptance path, and its pre-existing CSS/resource-path issues stay out of scope.
- Packaging and build: `src-tauri/tauri.conf.json` PDF.js worker resource source paths and `vite.config.ts` PDF.js optimize-deps entry; lazy reader/worker chunks grow slightly, while the startup budget stays unchanged.
- Tests and docs: PDF runtime/unit tests, PDF fixture tests, `docs/reader.md`, `docs/modules.md`, and `CHANGELOG.md`; no persistence or sync format changes. CBR cover extraction is explicitly out of scope for this change.

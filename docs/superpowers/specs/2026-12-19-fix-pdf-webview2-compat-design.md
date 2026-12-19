# PDF WebView2 Compatibility and Loading Fallback Design

Date: 2026-12-19

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/fix-pdf-webview2-compat/`

Normative product behavior, proposal, technical design, and task breakdown live in the
OpenSpec change:

- `openspec/changes/fix-pdf-webview2-compat/proposal.md`
- `openspec/changes/fix-pdf-webview2-compat/specs/pdf-reader/spec.md`
- `openspec/changes/fix-pdf-webview2-compat/design.md`
- `openspec/changes/fix-pdf-webview2-compat/tasks.md`

This document captures the approved Superpowers design rationale and planning boundaries and
points to those artifacts rather than duplicating the full specification. Where this document and
the OpenSpec change disagree, fix the disagreement rather than silently diverging.

## Context

Valid PDFs can be imported into the library but fail to open with the misleading error
`The PDF file is empty, i.e. its size is zero bytes.` The verified target for this fork is Windows;
the installed Windows WebView2 runtime is 138.0.3351.95. On that runtime:

- The current non-legacy `pdfjs-dist` 6.5.438 build depends on JavaScript built-ins unavailable in
  WebView2 138 (`Uint8Array.prototype.toHex` requires Chromium 140+;
  `Map`/`WeakMap.prototype.getOrInsertComputed` requires Chromium 145+). The same package ships a
  6.5.438 `legacy/` build with core-js polyfills for these APIs, and existing PDF tests already
  import `pdfjs-dist/legacy/build/pdf.mjs`.
- Tauri raw `Response` IPC payloads reach JavaScript as `ArrayBuffer`. Existing helpers
  (`cbr.ts`, `native-range-file.ts`, `tauri-epub-bridge.ts`) normalize
  `ArrayBuffer | Uint8Array | number[]`, but the PDF engine's `toSerializablePdfData`,
  `TauriPdfRangeTransport`, and whole-file fallback assume `Uint8Array`. The failed fallback turns
  a 5 MB `ArrayBuffer` into a zero-length `Uint8Array`, causing pdf.js's empty-file exception.
- The PDF open chain currently catches direct asset URL -> native range -> native whole file, but
  each catch discards the previous failure and the final fallback reports a runtime/transport
  failure as an empty file. Import-time PDF metadata/cover extraction fails silently the same way,
  leaving a generated fallback cover and filename title.
- `Reader.tsx` decides the `syncedWithoutFile` missing-file message from `kind`,
  `MissingPDFException`, or message-text checks. Rust `AppError` serializes as a plain message
  string and `errorKind()` does not classify native PDF probe errors, so the new failure path must
  carry a structured reason instead of relying on wording.

## Scope

In scope:

- Switch every runtime PDF.js value import, worker URL, Vite optimize-deps entry, and packaged
  Tauri worker resource source mapping to `pdfjs-dist/legacy/build/*`.
- Update the Foliate PDF runtime wrapper (`src/features/reader/foliate-js-runtime/pdf.js`),
  `scripts/sync-foliate-js.sh` rewrite targets, and refreshed runtime patches for import/path
  consistency only.
- Normalize Tauri raw binary payloads (`ArrayBuffer | Uint8Array | number[]`) at a shared boundary
  helper for whole-file PDF reads, range reads / `TauriPdfRangeTransport`, and `toSerializablePdfData`.
- Preserve direct asset URL -> native range -> native whole-file loading order, but carry stage
  errors into a pure failure classifier and structured `PdfLoadError`.
- Make range failures terminate promptly and propagate to the engine (race with loading task,
  clear/destroy cleanly) instead of hanging.
- Classify failures from native file-size/missing-unreadable facts and stage context, route early
  `data_not_provided` through the same error callback/log contract, and preserve
  `syncedWithoutFile` behavior through a structured reason and type guard.
- Log PDF import metadata/cover extraction failures and background PDF extraction failures instead
  of swallowing them.
- Add failing-first unit/fixture tests for old-runtime compatibility (including worker guard and
  executable import audit), binary IPC normalization, range failure handling, structured failure
  classification, and diagnostics; update `docs/reader.md`, `docs/modules.md`, and `CHANGELOG.md`.

Not in scope:

- Replacing PDF.js with a native engine or changing PDF rendering/layout/annotation behavior.
- CBR cover extraction (it shares the raw IPC type issue but also has caller source-path plumbing
  problems); handle it in a separate change.
- `%PDF-` header pre-validation before opening (PDF.js reports malformed documents as engine
  failures; a pre-check may be a separate change).
- Fixing the pre-existing missing `text_layer_builder.css` / `annotation_layer_builder.css` paths
  or runtime-relative resource resolution in the Foliate PDF wrapper; that wrapper is not in the
  library PDF-open acceptance path.
- Claiming acceptance on inherited Linux/Android runtimes; the legacy build remains compatible
  with them, but this fork's verified target is Windows.
- Persistence, sync, backup, asset-protocol scope, CSP, or database schema changes.
- Broadening `handlePdfError` beyond consuming the new structured reason while preserving existing
  checks for other error sources.

## Approaches Considered

### A. Test-first incremental slices matching OpenSpec tasks (selected)

Implement in four slices: native binary payload handling, PDF.js legacy runtime compatibility,
structured failure classification/diagnostics, then integration verification. Each slice writes a
failing regression test before fixing the implementation and runs targeted verification.

**Why selected:** It matches the approved OpenSpec tasks, keeps failures attributable to one
change, produces atomic commits, and covers both the reported bug and the latent fallback bugs.
Trade-off: direct PDF opening is restored after the runtime slice rather than in the first
commit, and the diagnostics/sync-book work lands slightly later.

### B. Switch the legacy runtime first, then everything else

Restore PDF opening immediately by switching to `pdfjs-dist/legacy/build/*`, then handle binary IPC
normalization, range propagation, error classification, and diagnostics.

**Rejected:** Faster initial symptom relief, but range/whole-file fallback bugs remain in the
meantime and the commit/test order departs from reproduce-first, making it easier to mask fallback
issues during validation.

### C. Minimal hotfix

Only switch PDF.js to legacy and fix `toSerializablePdfData` for `ArrayBuffer`, deferring range
failure propagation, structured classification, diagnostics, and extraction logging.

**Rejected:** Leaves range fallback able to hang or fail silently, leaves misleading empty-file
errors possible, leaves silent import extraction failures unobservable, and diverges from the
approved spec.

## Decisions

1. **Runtime compatibility**: Use the official `pdfjs-dist` legacy build for every runtime value
   import and worker URL. Update `pdfjs-runtime.ts`, `pdfjs-engine.tsx`, `pdf-helpers.ts`,
   `pdf-page-labels.ts`, `PdfPageCanvas.tsx`, `vite.config.ts` `optimizeDeps.include`, and
   `src-tauri/tauri.conf.json` worker resource source paths (destination paths unchanged). Keep
   type-only imports from `pdfjs-dist`.
2. **Foliate wrapper scope**: Update `foliate-js-runtime/pdf.js` and
   `scripts/sync-foliate-js.sh` mechanical paths to legacy, refresh
   `scripts/patches/pdf-js-runtime.patch`, and verify `pnpm foliate:check`. This is import/path
   consistency only, not a Foliate-PDF fix and not part of library PDF-open acceptance.
3. **Binary boundary**: Add `src/core/lib/tauri-bytes.ts` accepting
   `ArrayBuffer | Uint8Array | number[]`, returning a `Uint8Array` view/copy preserving
   `byteOffset`/`byteLength`. Update `toSerializablePdfData`, whole-file fallback, and
   `TauriPdfRangeTransport`. Reject zero-byte results for positive-length range requests.
4. **Range failure propagation**: Expose a failure signal from `TauriPdfRangeTransport` and race
   it with the PDF loading task; on failure destroy/clean up and record the stage error so the
   next fallback runs promptly without unhandled rejections.
5. **Pure classifier and structured error contract**: Add
   `src/features/reader/engines/pdf/pdf-load-failure.ts` exporting:
   - `PdfLoadFailureReason = "empty" | "missing_or_unreadable" | "engine_failure" | "data_not_provided"`
   - `PdfLoadStageFailure` (`direct_asset` / `native_range` / `native_file`)
   - source-facts input (`memory`, `file`, `probe_failed`, `none`) and `classify` returning
     `{ reason, userMessage }` without reading error message text
   - `PdfLoadError extends Error` with `readonly reason` and explicit `readonly cause?: unknown`
     (constructed as `new PdfLoadError(reason, userMessage, cause?)`, `message === userMessage`;
     explicit `cause` avoids relying on ES2022 `ErrorOptions` types absent from
     `tsconfig.json` `lib: ["ES2020", "DOM", "DOM.Iterable"]`)
   - `isPdfLoadError(error)` type guard so `Reader.tsx` does not use ad hoc `as any` access.
6. **Failure facts and reporting**: On total failure determine source facts in order: in-memory
   `pdfData.byteLength`; `prefetch_pdf_structure.file_size_bytes` when available; otherwise native
   `read_pdf_file_size` success `>0` / `==0` / reject. Log each stage cause via
   `src/core/lib/debug.ts` without book contents (stage, size, error name; no notes/text). Route
   the early "PDF data was not provided" guard through the same `PdfLoadError` callback/log path
   with `data_not_provided`. Update `Reader.tsx` `handlePdfError` to read `isPdfLoadError` and
   treat `missing_or_unreadable` as missing for `syncedWithoutFile`; do not add message-text
   matching on this classified path.
7. **Diagnostics**: Log PDF extraction failures in `cover-extractor.ts` (PDF catch), the engine
   background metadata path, and Reader background cover extraction.
8. **Testing and guards**: Failing-first tests for binary payloads/ranges, simulated old-runtime
   compatibility (delete/override new built-ins before dynamic import with `vi.resetModules()` and
   restore globals in `finally`), worker URL legacy guard (same-realm fake worker is not enough),
   executable audit forbidding non-type bare `pdfjs-dist` imports in `src` (excluding vendored
   `foliate-js`), classifier/`PdfLoadError` contracts, and extraction diagnostics. Keep existing
   source-reading tests passing without weakening assertions.
9. **Execution environment**: Commit only this task's documentation artifacts on `main` first
   (the OpenSpec change files and this spec; later the subsequent Superpowers plan). Never stage
   unrelated dirty files (OpenSpec archive moves, Android plugin permission files). Create an
   isolated native git worktree with a dedicated branch and its own `CARGO_TARGET_DIR` for
   implementation; do not share build directories. Use conventional commits, `git commit -s`, and
   `Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>`. Merge back and remove the
   worktree/branch only after explicit user confirmation. Never use `pkill -f`, bare
   `git stash`, or overlap gates in one worktree.

## Error Behavior Summary

- Confirmed non-zero file size, all stages failed -> `engine_failure`: report PDF
  engine/loading failure (not zero bytes); logs contain each stage cause.
- Confirmed zero file size -> `empty`: report file is empty.
- Native size probe failed -> `missing_or_unreadable`: report file missing or unreadable.
- No path and no provided data -> `data_not_provided`: preserve original prompt and log/report via
  the unified callback path.
- `syncedWithoutFile` + `missing_or_unreadable` -> preserve "synced from another device ... could
  not be downloaded" message.
- Malformed non-empty PDFs are reported by PDF.js as engine failures; no header preflight.

## Testing and Verification

1. **Native binary payloads (test-first):** `ArrayBuffer`, offset `Uint8Array`, and `number[]`
   inputs produce identical bytes for whole-file conversion and range chunks; empty payload is
   rejected; range reject / zero-byte positive range settles promptly and advances fallback.
2. **Runtime compatibility (test-first):** removing `toHex` / `getOrInsertComputed` before dynamic
   import still loads fixture PDF metadata/page/operator-list and `PDFDateString`/`TextLayer`
   paths; the test fails on the current modern build; worker URL guard asserts legacy; executable
   import audit covers all runtime value imports.
3. **Classifier and error contract:** all four reasons, source-facts branches, stage aggregation,
   message-change invariance, `PdfLoadError` fields (`message === userMessage`, `reason`,
   explicit `cause`), type guard, and `handlePdfError` `syncedWithoutFile` regression.
4. **Diagnostics:** mocked extraction failure calls diagnostic logger and includes size/error name
   without book contents.
5. **Existing source tests:** `pdf-initial-zoom`, `pdf-rendering-smoothness`, `pdf-scroll-retry`,
   `reader-title-resolution` remain green.
6. **Integration:** on Windows WebView2 138.0.3351.95 verify `pnpm dev:tauri` and built frontend:
   import/open valid multi-page PDF, correct page count, page-1 render, embedded metadata/cover,
   no empty-file error; reopen previously imported failing book and verify fallback cover/title
   recovery; verify empty/missing/unreadable/engine-failure UX and synced-without-file missing
   message; verify packaged worker resource mapping.
7. **Gates:** in a fresh checkout or when `dist/` is absent, run `pnpm build` once first (cargo
   clippy `--all-features` embeds `dist/`), then `pnpm gates` or equivalent explicit commands from
   `AGENTS.md`; record results and explicitly list Windows-unavailable platform gates rather than
   claiming they passed. After touching `vite.config.ts`, confirm `dist/index.html` preload list
   keeps PDF.js/reader lazy.
8. **Documentation:** update `docs/reader.md`, `docs/modules.md`, and the unreleased
   `CHANGELOG.md` entry; do not claim header validation; note CBR and Foliate runtime resource/CSS
   limitations as out of scope.

## Rollout and Rollback

No persisted or synced format changes; no migration script. Deploy as one frontend/build change.
Rollback is a normal code revert; recovered metadata/cover values remain valid.

## Open Questions

None.

# Tasks

## 1. Effective reflow typography calculation

- [x] 1.1 Add the pure reflow typography helper in `src/features/reader/lib/reader-typography.ts` computing `effectiveFontSize = fontSize * zoomMultiplier`, `measureCap = max(480, effectiveFontSize * 40)`, finite positive input sanitization with defaults `18`/`1`, 4-decimal rounding, and no new upper-bound clamping; verify with `pnpm typecheck` and unit tests.
- [x] 1.2 Add `tests/reader-typography.test.ts` covering equivalent font-size/Zoom combinations (for example 18×1.5 = 27×1), missing/non-positive/non-finite input fallbacks, 4-decimal rounding at decimal Zoom steps such as 110%, the 480px measure floor, non-clamping behavior, and `inkRenderScale` equivalence; verify with `pnpm test tests/reader-typography.test.ts`.

## 2. Reflow styles, engine, and ink width integration

- [x] 2.1 Update `src/features/reader/engines/foliate-styles.ts` so reflow `max-inline-size` uses `measureCap` from `effectiveFontSize` while fixed-layout behavior is unchanged; verify with style/engine tests covering 18/100% → 720px, 18/150% → 1080px, 24/100% → 960px, the 480px floor, and fixed-layout unchanged.
- [x] 2.2 Unify reflow root font-size application across `applyZoomToDocument`, `applyZoomSync`, and `buildFoliateStyles` so generated CSS and section inline styles use one effective font-size value with no `--reader-zoom` double multiplication; pass explicit fixed-layout context to generated CSS so fixed-layout/comic HTML font-size behavior is not multiplied by reflow Zoom; verify with tests for matching CSS/inline values at decimal Zoom steps, idempotent sync behavior, and fixed-layout CSS regression.
- [x] 2.3 Update `inkRenderScale`/`getInkRenderScale` and `getScrollDistance` to use the effective typography scale while preserving the exported width API and fixed-pixel publisher width contract; verify with tests for equivalent width/geometry scaling, scroll distance after font-size or Zoom changes, and `forcePublisherStyles` boundary.
- [x] 2.4 Add regression coverage in `tests/foliate-ink-render.test.ts` and/or `tests/foliate-ink-engine-modules.test.ts` proving v2 text, block, box, section, and mixed strokes match equivalent font-size behavior under settings-driven Zoom in unconstrained layouts and viewport-constrained paged/scroll layouts; verify with `pnpm test tests/foliate-ink-render.test.ts tests/foliate-ink-engine-modules.test.ts tests/reflow-ink-v2.test.ts`.

## 3. Authoritative settings application and coalesced settled redraw

- [x] 3.1 Make `handleExternalStyleChange` the authoritative runtime settings application path (including `layout`/theme/flow/zoom/font/measure synchronization) and narrow `ReaderViewport` runtime-effect duplicates so Zoom and font-size changes use one application path; verify settings-driven Zoom, font-size, layout, and flow updates with engine tests that no paginator render uses the previous font size.
- [x] 3.2 Cover initial open with non-default `fontSize`/Zoom in paged and scroll flows, and scroll 50% → paged 100% minimum-Zoom clamping, asserting effective typography/measure cap and ink resolution use the clamped/current values exactly once; verify with targeted engine/render tests (`tests/reader-initial-typography.test.ts` exercises real `FoliateEngine.open` with mocked foliate view for paged 24px/150% → 36px/1440px and scroll 18px/150% → 27px/1080px plus first v2 ink geometry/width).
- [x] 3.3 Ensure settings-driven Zoom and font-size changes converge on one coalesced ink resolution against settled layout, including rapid slider changes and pagination compensation; verify with engine/renderer tests counting final resolution/redraw behavior and asserting no stale-font geometry remains.

## 4. Documentation and real-browser E2E coverage

- [x] 4.1 Update `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/user/reading.md`, `docs/user/highlights-and-notes.md`, and `CHANGELOG.md` to document canonical terms (`effectiveFontSize`, `measureCap`, `columnWidth`), Layout Zoom/Size relationship, width/measure contract, viewport-constrained paged/scroll reflow limitation, unchanged fixed-layout/v1 compatibility, and no migration; keep existing Type → Size and Layout → Zoom labels/ranges/persisted fields unchanged and only clarify their shared scale in docs; verify links/content accuracy and no drifting test counts.
- [x] 4.2 Update `e2e/specs/reflow-ink-scaling.test.mjs` for the scaled measure cap while keeping paged/scrolled font-size, Zoom, line-height, resize, media box, and page-turn expectations aligned; add a scroll-mode equivalence check comparing Zoom 150% at font size 18 with font size 27 at Zoom 100% using rendered ink bounds (width/left/top within tolerance), settled layout signature equality, and stored v2 ink geometry equality (computed font size and measure cap are asserted in Vitest, not through the closed-shadow iframe in E2E), keeping paged constrained-viewport equivalence in Vitest; verify with `node --check`, E2E helper/list checks, and `pnpm e2e reflow-ink-scaling` where the native harness is supported (record any Windows-host limitation).

## 5. Integration verification

- [x] 5.1 Run `pnpm typecheck`, `pnpm check:design`, targeted ink/typography suites, full `pnpm test`, and `pnpm build`; fix failures at root cause and verify no regression in existing v1 legacy ink, fixed-layout/PDF/comic ink, or startup budget. Run `pnpm foliate:check` if applicable and record checks that require unavailable host environments.
- [x] 5.2 Mark completed tasks in `openspec/changes/reflow-zoom-effective-font-scale/tasks.md` only after their verification passes, note any environment-only E2E limitation, and verify `openspec validate reflow-zoom-effective-font-scale --strict`.

### Verification notes (2026-12-16)

- Passed on Windows: `pnpm typecheck`; targeted ink/typography suites (9 files, 117 tests, including initial-open `FoliateEngine.open` paged/scroll coverage and effective-settings `updateReaderSettings` integration); `pnpm check:design`; full `pnpm test` (257 files, 2469 tests); `pnpm build` (startup JS 654 kB within the 700 kB budget); `node --check e2e/specs/reflow-ink-scaling.test.mjs`; `node --test e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs` (8 tests); `pnpm e2e reflow-ink-scaling --list`; `openspec validate reflow-zoom-effective-font-scale --strict` (valid; prints the expected archive info warning that `reflow-ink-anchoring` requires the `reflow-ink-scale-normalization` prerequisite first).
- Native E2E `pnpm e2e reflow-ink-scaling` was not run on Windows; it requires a supported Linux host with WebKitGTK/WebDriver/tauri-driver (tracked in Workflow follow-up).
- `pnpm foliate:check` is unavailable on this Windows host because `bash` resolves to WSL with no installed Linux distribution. `git diff --name-only 309b273a..HEAD` confirms no changes under `src/features/reader/foliate-js/` or `src/features/reader/foliate-js-runtime/`.

## Workflow follow-up

- Run the native Tauri/WebKit E2E scenario on a supported Linux host before release/tagging and record the result.
- Archive the change after review and maintainer approval, then verify archived specs match implementation behavior.
- The `reflow-ink-anchoring` delta in this change requires the prerequisite `reflow-ink-scale-normalization` change to be archived/synced first; `openspec validate` may print an archive info warning about this prerequisite. Archive workflow must handle the prerequisite before archiving this change.

# Modu Rebrand (Full Clean-Cut Rename) Implementation Design

Date: 2026-12-18

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/modu-rebrand/`

Normative product behavior, proposal, design, and task breakdown live in the OpenSpec change (`proposal.md`, `design.md`, `specs/modu-identity/spec.md`, `tasks.md`) and `docs/adr/0001-modu-clean-cut-rename.md`. This document captures the agreed implementation-level design; where it and the OpenSpec change disagree, fix the disagreement rather than silently diverging.

## Context and Scope

The visible rebrand phase already landed Modu's application identity (`io.github.jeonhae.modu`), icon pipeline, visible UI/Rust copy, updater/support/announcement removal, and vault/backup/log naming. This change performs the complete rename from Theorem/theorem to Modu/modu across all code, build/CLI names, persisted/synced/runtime contracts, Android assets, packaging/CI, active documentation, and test fixtures, using a clean-cut policy with no migration code, plus a one-time reset of the existing Modu development data.

The older `docs/superpowers/specs/2026-12-17-modu-rebrand-design.md` and `docs/superpowers/plans/2026-12-17-modu-rebrand.md` describe the earlier visible-only phase and remain untouched as historical artifacts. This new spec is the implementation design for the full rename.

## Clean-Cut Contract

- Namespace stays `io.github.jeonhae.modu`; `productName`/`mainBinaryName` stay `Modu`; pinned MSI `upgradeCode` remains `33ce22ab-c056-58c0-99c4-d51feb817236`.
- No old-name compatibility layer, rename migration, or dual readers. Existing `%APPDATA%\io.github.jeonhae.modu` and `%LOCALAPPDATA%\io.github.jeonhae.modu` are reset once at acceptance time; `%APPDATA%\work.fundamentals.theorem`/`%LOCALAPPDATA%\work.fundamentals.theorem` and old `<vault>/Theorem` folders stay untouched.
- Cross-language/shared contracts move atomically in the same commit/slice so definitions, consumers, and tests never disagree:
  - Disk: `modu.db` (with `-wal`/`-shm`, `modu.db.pre-restore`), `modu-app.lock`, `db-snapshots/modu-*`, `.modu-backup` extension and `modu-backup` format.
  - Runtime: `modu-cover://`/CSP `modu-cover`, event `modu://open-files`, ALPN `modu-sync/v1`/`modu-file/v1`, `SYNC_PROTOCOL = 6`, pairing salt `modu-pair-code-v1`, savepoint `modu_atomic_write`, `modu_import` in Rust+Android.
  - Storage/UI: all `modu-*` KV/IndexedDB/localStorage/sessionStorage keys and Zustand persist store names, CustomEvent names, DOM/CSS/ids/classes/attributes, `__MODU_CORE_WORKER__`/`__MODU_WASM_BYTES__`/`__modu_ink_preview__`, EPUB item id `modu-cover`, TTS utterance ids `modu-*`/`modu-tts-*`.
  - Build/command/platform: Cargo `modu`/`modu_lib`/`modu-core`/`modu-sync-core`, package.json name `modu`, WASM `modu_core` artifacts/worker paths, CLI `modu` and version JSON `name: "modu"`, `MODU_*` environment variables (no old alias), Android plugin namespaces `io.github.jeonhae.modu.ttsaudio`/`io.github.jeonhae.modu.libraryscan`, generated MainActivity package/theme `Theme.modu`, JNI `Java_io_github_jeonhae_modu_MainActivity_initNdkContext`, `ic_stat_modu`, `Downloads/Modu`/`Pictures/Modu`.
  - Packaging: `io.github.jeonhae.modu.*` Linux IDs/files, Homebrew `modu.rb`, Winget Jeonhae/Modu namespace, Arch `modu-bin`/`Modu_*` templates (`packaging/arch/PKGBUILD`, `.SRCINFO`, `docs/PKGBUILD`), remove upstream AppStream screenshot URLs.
  - Repo surfaces: delete `.github/actions/notify-landing/` and its `release.yml` call; remove updater `.sig`/`TAURI_SIGNING_*` steps/temp names and update release-asset tests; `wrangler.jsonc`→`modu-app`; delete unused `functions/api/announcements.ts` (keep `gutenberg.ts`); rename vendor `THEOREM.md`→`MODU.md` with Modu content/references; update `docs/SIGNING-KEYS.md` future key/alias examples and `AGENTS.md` secret-path example without reading keys.
- Explicit preserved exceptions stay unchanged: MIT `LICENSE`, `TRADEMARKS.md`, attribution/copyright strings ("Based on Theorem by Fundamentals", "Based on Theorem, Copyright (c) 2026 Fundamentals"), older `CHANGELOG.md` entries, historical archives (`docs/plans/` including non-done and `2026-11-08-theorem-account-discovery.md`, `docs/research/` including non-done, `docs/releases/`, `docs/superpowers/`), external companion name `Theorem Neural Voice`, third-party `Fundaments.work`/`catalog.fundaments.work`/`Fundaments Library`, the new ADR (records old name in rationale), `openspec/` change/archive documents, and negative tests that intentionally reference old `<vault>/Theorem` or `.theorem-backup`. The repo-wide audit scans tracked active sources/docs and excludes `.git`, `node_modules`, `src-tauri/target`, `dist`, other build/dependency artifacts, and lockfiles (verified separately).
- Documentation/asset decisions: delete `Screenshots/` and `docs/screenshots/` and strip embeds from `docs/user/*`; update `docs/release.md` to drop dead `Screenshots/README.md`/`manifest.json` references and obsolete upstream release/updater/notify-landing workflow text; amend the existing `[Unreleased]` CHANGELOG Modu entry and add the full-rename entry; `docs/vault-sync.md` examples use `modu-*`.

## Execution Environment

- Commit only this task's documentation artifacts on `main` first (four OpenSpec files, `docs/adr/0001-modu-clean-cut-rename.md`, this spec, and the subsequent Superpowers plan). Never stage pre-existing unrelated dirty files (OpenSpec archive moves, Android plugin permission files).
- Create an isolated native git worktree with a dedicated branch (for example `modu-rebrand-full`), move the working session there, and use its own `src-tauri/target`/`CARGO_TARGET_DIR`; do not share build directories with the main worktree.
- Install the `wasm32-unknown-unknown` target and the `wasm-bindgen-cli` version matching `src-tauri/Cargo.lock`'s `wasm-bindgen`; record versions.
- All implementation commits use conventional messages, `git commit -s`, and end with `Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>`. Never `pkill -f`, use bare `git stash`, or overlap gate/build/test commands in one worktree. Merge back to `main` and remove worktree/branch only after explicit user confirmation.

## Phased Implementation Plan

Each phase is split into atomic commits per concern and ends with a checkpoint (targeted tests/typecheck/check), with failures fixed before moving on. Full gates run at the end.

### Phase 0 — Preparation
- Commit documentation artifacts on `main` (this spec, OpenSpec files, ADR, plan once written).
- Create the isolated worktree/branch and move the session; install WASM target and matching `wasm-bindgen-cli`.

### Phase 1 — Build, CLI, Environment, and WASM Identity
- Rename Cargo workspace/package/lib/bin (`modu`, `modu_lib`), crates (`modu-core`, `modu-sync-core`), Rust imports/workspace/dependencies, `Cargo.lock`; update package.json name/`build:wasm`/lockfile.
- Rename CLI command/usage/version JSON (`modu`), CLI/TUI copy; rename all `THEOREM_*` env vars to `MODU_*` with no alias across Rust/TS/tests/scripts/e2e; rename Vite globals to `__MODU_CORE_WORKER__`/`__MODU_WASM_BYTES__`.
- Regenerate tracked WASM artifacts and glue as `modu_core` (`src/core/wasm/modu_core.*`, `public/wasm/modu_core_bg.wasm`) with matching `wasm-bindgen`; rename `theorem-core.ts` bridge/worker paths and tests (`tests/modu-core.test.ts`).
- Probe Windows Tauri build early to detect the Cargo bin `modu` vs `mainBinaryName: "Modu"` case-insensitive collision; if the rename fails, define and record an explicit binary naming fallback rather than reverting the rename.
- Checkpoint: `cargo check` + targeted Rust tests; `pnpm typecheck`; affected Vitest; CLI help/version smoke.

### Phase 2 — Persisted, Storage, and Sync Contracts
Split into small cohesive slices, each keeping related definitions/usages/tests together:
- 2a Database/backup/vault: `modu.db`/`modu-app.lock`/pre-restore/snapshots/savepoint, `.modu-backup`/`modu-backup` (Rust + `db-backup.ts`/`BackupSection.tsx` UI/filters/errors; reject old `.theorem-backup`), vault legacy guards in `vault-sync.ts` and `settingsStore.ts` (`modu-highlights`/`modu-vocabulary`).
- 2b Frontend storage and DOM: Zustand persist store names (`modu-library`/`settings`/`rss`/`opds`/`vocabulary`), all localStorage/sessionStorage/IndexedDB keys, CustomEvents, DOM/CSS/attributes (`modu-selection-overlay`, `modu-print-root`, `modu-printing`, `data-modu-lens`), `__modu_ink_preview__`, EPUB item id `modu-cover`, TTS utterance ids; update definitions, consumers, and tests.
- 2c Sync/runtime: `SYNC_PROTOCOL = 6`, ALPNs `modu-sync/v1`/`modu-file/v1`, pairing salt `modu-pair-code-v1`, `modu-cover://`/CSP/url-safety/cover URLs, event `modu://open-files`, sync KV/blob keys, cache keys (`modu-stardict:*`, `modu-tts-cache`); apply foliate runtime changes only via `scripts/sync-foliate-js.sh --refresh-patches` and never edit vendored `foliate-js`; verify `pnpm foliate:check`.
- Checkpoint after each slice: affected Rust/Vitest tests and `pnpm typecheck`; targeted sync scenario/pairing/merge tests.

### Phase 3 — Android
- Rename plugin identifiers/namespaces and Kotlin package declarations/tests/manifests/Gradle namespaces, plugin Cargo metadata; `src-tauri/gen/android` application package/MainActivity path and manifest theme `Theme.modu` with matching resources; JNI export in `src-tauri/src/android.rs` to `Java_io_github_jeonhae_modu_MainActivity_initNdkContext`; `ic_stat_modu.xml` silhouette and references; `Downloads/Modu`/`Pictures/Modu`; `modu_import` in Rust+Android; prefs/channel/actions/utterance ids.
- Checkpoint: structural/source checks + Rust crate compile; explicitly do not claim Android runtime/build verification.

### Phase 4 — Packaging, CI, Scripts, Cloud, Vendor, E2E
- Update packaging (`packaging/*` including Linux metainfo/desktop IDs/content and removal of upstream `<screenshots>` URLs, Homebrew `modu.rb`, Winget Jeonhae/Modu namespace, Arch `PKGBUILD`/`.SRCINFO`, `docs/PKGBUILD`, `docs/DISTRIBUTION.md` references), `scripts/install-linux.sh`/`uninstall-linux.sh`, release-asset tests/checks (`check-release-assets.test.mjs` drops `.sig`, `release-target.test.cjs` names), `ci-changes` paths.
- Update `.github/workflows/release.yml` (Modu names/links, drop obsolete updater `.sig`/`TAURI_SIGNING_*`/`theorem-*` temp names and notify-landing invocation, keep platform installer builds), delete `.github/actions/notify-landing/action.yml`, CodeQL/Dependabot metadata, `wrangler.jsonc` `modu-app`, delete `functions/api/announcements.ts` (keep `gutenberg.ts`), vendor `THEOREM.md`→`MODU.md` content/references, e2e `MODU_E2E_*`/binary path/APP_ID/regex/watermark/comments.
- Checkpoint: script/e2e helper tests where runnable, workflow/static checks, grep audit for modified surfaces.

### Phase 5 — Active Documentation, Screenshots, Tests/Fixtures
- Update `docs/user/*` (all naming/CLI/download/backup/DB/storage references; remove `../screenshots/...` embeds), all active `docs/*.md` (including `docs/release.md`, `docs/discover.md` wasm-bindgen `modu_core` command, `docs/vault-sync.md` frontmatter examples, `docs/SIGNING-KEYS.md` future `modu` key/alias examples with signing-unconfigured note), README/CONTRIBUTING/SECURITY, `context.md`, root `design.md`, `AGENTS.md` (including `~/.tauri/modu.key` example without reading keys), `ui-gallery.html`/`index.html`; delete `Screenshots/`/`docs/screenshots/`; amend existing `[Unreleased]` CHANGELOG entry and add the new full-rename entry.
- Update all remaining tests/fixtures/source-text assertions: `tests/modu-rebrand-invariants.test.ts` (new Modu contract + explicit exception/negative-fixture allowlist), fixture Markdown/PDF text, remaining `work.fundamentals.theorem` fixtures, comments sweep, remaining identifiers not already in Phase 1/2/3.
- Checkpoint: `pnpm test`, `pnpm check:design`, docs invariant tests.

### Phase 6 — Acceptance, Data Reset, and Audit
- Run the explicit audit over tracked active sources/docs (excluding `.git`/`node_modules`/`src-tauri/target`/`dist`/build artifacts; lockfiles checked separately) with the allowlist documented in the OpenSpec change; verify no active residual outside exceptions/negative fixtures/`openspec/`.
- Stop relevant processes, delete `%APPDATA%\io.github.jeonhae.modu` and `%LOCALAPPDATA%\io.github.jeonhae.modu` once (old `work.fundamentals.theorem` untouched), then verify fresh `modu.db`/`modu-app.lock`/`modu.log`/WebView state on launch.
- Full gates in order: `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm check:design`, `pnpm test`, `pnpm build`, `pnpm foliate:check`; `cargo fmt --check`, `cargo clippy --all-features --all-targets -- -D warnings`, `cargo test --workspace --lib --tests`; `pnpm tauri build` (verify `Modu.exe`/MSI/NSIS/pinned upgradeCode and binary collision handling) and `pnpm dev:tauri`/installed CLI smoke.
- Verify `modu` CLI contract, new data dir/logs, icons/brand/links, disabled updater/support/announcements, no upstream network calls; report unverified Android/non-Windows runtime checks explicitly.

## Testing and Verification Details

- Automated tests must cover every renamed contract and clean-cut rejection behavior (old `.theorem-backup`, protocol-5/incompatible peers, old pairing codes), not just happy paths; update existing tests rather than weakening unrelated assertions.
- Keep negative tests that intentionally reference old `<vault>/Theorem` or `.theorem-backup` and explicitly whitelist them in audits; never use broad exclusions that hide active files.
- Source-reading checks stay consistent with AGENTS.md test placement rules; behavior tests are preferred where possible.
- No claim of completion without running the gates listed in Phase 6 and recording commands/results; Android/Linux/macOS changes are reported as updated but not runtime-verified on this Windows machine.

## Risks and Rollback

- Binary case-collision, WASM tool version mismatch, cross-language half-renames, Android JNI/package mismatch, data reset, and dirty-main-worktree risks are mitigated as described in the OpenSpec design and phased plan; an early Windows Tauri build probe catches binary naming early.
- Rollback: discard the isolated implementation branch/worktree; `main` retains only the approved documentation commit. Data reset is performed only after code/build verification; `work.fundamentals.theorem` is never touched. No database/schema migration is involved.
- Sync protocol 5 peers and old pairing codes are intentionally incompatible under clean cut; docs/CHANGELOG state devices must upgrade to protocol 6 and re-pair.

## Acceptance Checklist

- [ ] OpenSpec `modu-rebrand` tasks 7.1–7.12 and 8.1–8.15 completed and verified (existing superseded tasks remain recorded as history).
- [ ] All shared/cross-language contracts renamed atomically with definitions, consumers, and tests.
- [ ] Android/packaging/CI/Cloudflare/vendor/e2e/docs changes implemented and statically tested where non-Windows.
- [ ] Screenshots directories deleted and no dangling refs; docs/SIGNING-KEYS/AGENTS examples updated safely.
- [ ] One-time data dir reset performed; fresh `modu.db`/`modu-app.lock`/`modu.log` verified; old upstream data untouched.
- [ ] Full Node/Rust gates, `pnpm foliate:check`, Windows `pnpm tauri build`, CLI/dev smoke, and repo-wide audit pass; unverified platforms reported.

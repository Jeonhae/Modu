# Modu Full Clean-Cut Rename Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the clean-cut rename from Theorem/theorem to Modu/modu across code, build/CLI identities, persisted/synced/runtime contracts, Android assets, packaging/CI, documentation, and tests without migration compatibility, then verify on Windows.

**Architecture:** Follow the approved design in `docs/superpowers/specs/2026-12-18-modu-rebrand-design.md` and the normative OpenSpec change in `openspec/changes/modu-rebrand/`. Work in an isolated worktree/branch in six phases; shared identifiers move atomically with definitions, consumers, and tests; each phase ends with a green checkpoint; final acceptance resets the `io.github.jeonhae.modu` dev data once and runs full gates, Windows build/smoke, and the tracked-file audit.

**Tech Stack:** React 19, TypeScript, Vite 8, Zustand, Vitest + jsdom, Tauri 2, Rust workspace (Cargo), wasm-bindgen 0.2.128, Android Kotlin/Gradle project, PowerShell 5.1/7, Git worktree.

**Normative references:**
- `openspec/changes/modu-rebrand/proposal.md`, `design.md`, `specs/modu-identity/spec.md`, `tasks.md`
- `docs/adr/0001-modu-clean-cut-rename.md`
- `docs/superpowers/specs/2026-12-18-modu-rebrand-design.md`

**Task coverage map:** Phase 1 → OpenSpec 7.1, 7.2, 8.1, 8.5; Phase 2 → 7.3, 7.4, 7.5, 8.2, 8.3, 8.8, 8.10, 8.13; Phase 3 → 7.6, 8.6 (Android), 8.8 (JNI/import); Phase 4 → 7.7, 8.6 (packaging), 8.7, 8.14, 8.15; Phase 5 → 7.8, 7.11, 8.9, 8.11, 8.12; Phase 6 → 7.9, 7.10, 7.12, 8.4.

---

## Shared helper (defined once; used by all rename tasks)

Run in PowerShell inside the implementation worktree. It rewrites only UTF-8 without BOM and leaves line endings untouched.

```powershell
function Replace-Literals {
    param(
        [Parameter(Mandatory)][string[]]$Paths,
        [Parameter(Mandatory)][hashtable]$Map
    )
    $enc = New-Object System.Text.UTF8Encoding($false)
    foreach ($file in $Paths) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
        $full = (Resolve-Path -LiteralPath $file).Path
        $text = [IO.File]::ReadAllText($full)
        $updated = $text
        foreach ($key in $Map.Keys) { $updated = $updated.Replace($key, $Map[$key]) }
        if ($updated -ne $text) { [IO.File]::WriteAllText($full, $updated, $enc) }
    }
}
```

For path lists, use tracked active files, e.g.:

```powershell
$codeFiles = git ls-files -- src src-tauri tests scripts e2e package.json | Where-Object {
    $_ -notmatch '^(src-tauri/Cargo\.lock|src-tauri/vendor/|src/features/reader/foliate-js/|docs/|openspec/)'
}
```

---

## Task 1: Isolated Worktree and WASM Toolchain

**Files:** none in repo (environment only).

- [ ] **Step 1: Confirm plan is committed on `main`**

Run: `git log -1 --oneline`  
Expected: latest commit is the plan commit on `main`; existing unrelated dirty files remain unstaged.

- [ ] **Step 2: Create the isolated worktree**

Use the native OpenCode worktree tool (or `using-git-worktrees` skill) to create worktree/branch `modu-rebrand-full` from `main`. Move the working session into it (`tools.opencode.session.move`). Run in the worktree: `git rev-parse --show-toplevel` and `git status --short`.  
Expected: top-level is the new worktree; working tree clean (pre-existing unrelated dirty changes stay in the original `main` worktree).

- [ ] **Step 3: Install and verify WASM toolchain**

Run:
```powershell
rustup target add wasm32-unknown-unknown
rustup target list --installed | Select-String 'wasm32-unknown-unknown'
cargo install wasm-bindgen-cli --version 0.2.128 --locked
wasm-bindgen --version
```
Expected: `wasm32-unknown-unknown` listed and `wasm-bindgen 0.2.128`.

- [ ] **Step 4: Install dependencies in the worktree**

Run: `pnpm install --frozen-lockfile`  
Expected: exits 0, links `node_modules` in the worktree.

---

## Task 2: Cargo, Package, and CLI Build Identity

Maps to OpenSpec 7.1. No Rust `theorem*` storage identifiers are changed here (Phase 2).

**Files:**
- Rename directories: `src-tauri/crates/theorem-core/` → `src-tauri/crates/modu-core/`, `src-tauri/crates/theorem-sync-core/` → `src-tauri/crates/modu-sync-core/`
- Modify: `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `package.json`, `pnpm-lock.yaml`, `src-tauri/src/**`, `src-tauri/crates/**`, `src-tauri/tests/cli.rs`, `src-tauri/plugins/**/Cargo.toml` (metadata only), `scripts/ci-changes.sh`

- [ ] **Step 1: Update CLI contract tests first (fail before implementation)**

In `src-tauri/tests/cli.rs` replace:
- `env!("CARGO_BIN_EXE_theorem")` → `env!("CARGO_BIN_EXE_modu")`
- `assert_eq!(json(&out), serde_json::json!({ "name": "theorem", "version": env!("CARGO_PKG_VERSION") }));` → `"name": "modu"`
- `stdout(&help).contains("Usage: theorem")` → `contains("Usage: modu")`
- `stdout(&sub).contains("Usage: theorem library")` → `contains("Usage: modu library")`
Then run from `src-tauri/`: `cargo test --test cli version_json_reports_theorem_cli_contract`  
Expected: FAIL (compile error: no binary `modu`/symbol or assertion mismatch).

- [ ] **Step 2: Rename crate directories**

Run:
```powershell
git mv src-tauri/crates/theorem-core src-tauri/crates/modu-core
git mv src-tauri/crates/theorem-sync-core src-tauri/crates/modu-sync-core
```

- [ ] **Step 3: Rename Rust crate/package/import identifiers**

Run:
```powershell
$rustFiles = git ls-files -- src-tauri/src src-tauri/crates src-tauri/plugins src-tauri/Cargo.toml src-tauri/tests package.json scripts/ci-changes.sh
$map = [ordered]@{
    'theorem-sync-core' = 'modu-sync-core'
    'theorem-core'      = 'modu-core'
    'theorem_sync_core' = 'modu_sync_core'
    'theorem_core'      = 'modu_core'
    'theorem_lib'       = 'modu_lib'
}
Replace-Literals -Paths $rustFiles -Map $map
```
Then edit `src-tauri/Cargo.toml`:
- `name = "theorem"` → `name = "modu"` (package only)
- `default-run = "theorem"` → `default-run = "modu"`
Edit `package.json`:
- `"name": "theorem"` → `"name": "modu"`
- `"build:wasm": "cargo build --manifest-path src-tauri/Cargo.toml -p theorem-core --target wasm32-unknown-unknown --release"` → `-p modu-core`
Edit `src-tauri/src/cli.rs`:
- `name = "theorem",` → `name = "modu",`
- `std::iter::once("theorem".to_string())` → `std::iter::once("modu".to_string())`
- `"name": "theorem",` → `"name": "modu",`
- `println!("theorem {}", env!("CARGO_PKG_VERSION"));` → `println!("modu {}", env!("CARGO_PKG_VERSION"));`
Edit CLI usage strings (tracked files):
```powershell
$usageFiles = @(
  'src-tauri/src/cli/library.rs',
  'src-tauri/src/cli/ingest.rs',
  'src-tauri/src/cli/opds.rs'
)
Replace-Literals -Paths $usageFiles -Map @{ 'usage: theorem' = 'usage: modu' }
```
Update plugin metadata in `src-tauri/plugins/mobile-folder-scan/Cargo.toml`:
- `description = "Android folder picker/scan plugin used by Theorem."` → `... used by Modu.`
- `homepage = "https://github.com/fundaments-work/Theorem"` → `homepage = "https://github.com/Jeonhae/Modu"`
- `repository = "https://github.com/fundaments-work/Theorem"` → `repository = "https://github.com/Jeonhae/Modu"`

- [ ] **Step 4: Update lockfile and verify build**

Run from `src-tauri/`:
```powershell
cargo check --workspace
cargo test --test cli version_json_reports_theorem_cli_contract
cargo test --lib identity_tests
```
Expected: compile succeeds, CLI test passes with JSON `"name": "modu"` and `Usage: modu`; `src-tauri/Cargo.lock` now names workspace packages `modu`/`modu-core`/`modu-sync-core`.

- [ ] **Step 5: Commit**

```powershell
git add src-tauri/Cargo.toml src-tauri/Cargo.lock package.json pnpm-lock.yaml src-tauri/crates src-tauri/src src-tauri/tests/cli.rs src-tauri/plugins/mobile-folder-scan/Cargo.toml scripts/ci-changes.sh
git commit -s -m "feat(build): rename Cargo and CLI identities to modu" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 3: Environment Variables, Vite Globals, WASM Artifacts, and Core Bridge

Maps to OpenSpec 7.2, 8.1, 8.5.

**Files:**
- Modify: `src/**`, `src-tauri/**`, `tests/**`, `package.json` (for env/global names)
- Rename: `src/core/lib/theorem-core.ts` → `src/core/lib/modu-core.ts`, `tests/theorem-core.test.ts` → `tests/modu-core.test.ts`, tracked WASM artifacts
- Regenerate: `src/core/wasm/modu_core.js`, `modu_core.d.ts`, `modu_core_bg.wasm`, `modu_core_bg.wasm.d.ts`, `public/wasm/modu_core_bg.wasm`

- [ ] **Step 1: Update focused tests to expect Modu names (fail first)**

Update `tests/setup.ts`: `path.resolve(__dirname, "../src/core/wasm/theorem_core_bg.wasm")` → `modu_core_bg.wasm`; keep global property name old until implementation then update assertion/import paths in `tests/edge-cloudflare-wasm-worker-opfs.test.ts` (`../src/core/lib/theorem-core` → `modu-core`, `initTheoremCoreWasm` → `initModuCoreWasm`, test description `modu-core.wasm`), and rename `tests/theorem-core.test.ts` → `tests/modu-core.test.ts` with imports from `../src/core/lib/modu-core`.  
Run: `pnpm test tests/edge-cloudflare-wasm-worker-opfs.test.ts`  
Expected: FAIL (missing `modu-core` module/export).

- [ ] **Step 2: Rename environment variables and build globals**

Run:
```powershell
$envFiles = git ls-files -- src src-tauri tests package.json | Where-Object {
    $_ -notmatch '^(src-tauri/Cargo\.lock|src-tauri/vendor/|src/features/reader/foliate-js/|src-tauri/gen/)'
}
Replace-Literals -Paths $envFiles -Map @{
    'THEOREM_' = 'MODU_'
    '__THEOREM_CORE_WORKER__' = '__MODU_CORE_WORKER__'
    '__THEOREM_WASM_BYTES__'  = '__MODU_WASM_BYTES__'
}
```
This covers `THEOREM_DATA_DIR`, `THEOREM_TTS_*`, `THEOREM_BENCH_DIR`, `THEOREM_ANN_BENCH_DIR`, `THEOREM_DISABLE_MDNS`, `THEOREM_WEBKIT_WORKAROUNDS`, `THEOREM_BUILD_DATE`, `THEOREM_GIT_HASH`, `THEOREM_USER_AGENT`, `THEOREM_TEST_MOBI`, `THEOREM_CORE_WORKER__`, `THEOREM_WASM_BYTES__`, `THEOREM_E2E_*` (in `src`, `src-tauri`, `tests`; scripts/e2e handled in Task 9).

- [ ] **Step 3: Rename frontend core bridge files and paths**

Run:
```powershell
git mv src/core/lib/theorem-core.ts src/core/lib/modu-core.ts
git mv tests/theorem-core.test.ts tests/modu-core.test.ts
$tsFiles = git ls-files -- src tests | Where-Object { $_ -notmatch '^(src/features/reader/foliate-js/|src-tauri/)' }
Replace-Literals -Paths $tsFiles -Map @{
    'theorem-core'             = 'modu-core'
    'initTheoremCoreWasm'      = 'initModuCoreWasm'
    'wasm/theorem_core.js'     = 'wasm/modu_core.js'
    'theorem_core_bg.wasm'     = 'modu_core_bg.wasm'
    'wasm/theorem_core_bg'     = 'wasm/modu_core_bg'
}
```
Verify with `rg -n 'theorem_core|theorem-core|initTheoremCoreWasm|THEOREM_' src tests` expected no matches except intentional test fixtures not named here.

- [ ] **Step 4: Rebuild tracked WASM artifacts**

Run from `src-tauri/`:
```powershell
cargo build -p modu-core --target wasm32-unknown-unknown --release
wasm-bindgen --target web --out-dir ../src/core/wasm --out-name modu_core target/wasm32-unknown-unknown/release/modu_core.wasm
```
Then from repo root:
```powershell
Remove-Item src/core/wasm/theorem_core.js, src/core/wasm/theorem_core.d.ts, src/core/wasm/theorem_core_bg.wasm, src/core/wasm/theorem_core_bg.wasm.d.ts -ErrorAction SilentlyContinue
Copy-Item src/core/wasm/modu_core_bg.wasm public/wasm/modu_core_bg.wasm -Force
Remove-Item public/wasm/theorem_core_bg.wasm -ErrorAction SilentlyContinue
```
Expected files exist: `src/core/wasm/modu_core.js`, `modu_core.d.ts`, `modu_core_bg.wasm`, `modu_core_bg.wasm.d.ts`, `public/wasm/modu_core_bg.wasm`.

- [ ] **Step 5: Run focused tests and typecheck**

Run: `pnpm test tests/modu-core.test.ts tests/edge-cloudflare-wasm-worker-opfs.test.ts`  
Expected: PASS.  
Run from `src-tauri/`: `cargo test --lib http::tests`  
Expected: PASS (User-Agent/env assertions updated).

- [ ] **Step 6: Commit**

```powershell
git add src src-tauri tests package.json
git commit -s -m "feat(native): rename MODU env vars and modu_core WASM bridge" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 4: Database, Backup Format, Snapshots, and Vault Guards

Maps to OpenSpec 7.3, 8.2 (DB/backup parts), 8.13 (vault guards). Values not named here stay for Task 5/6.

**Files:**
- Rust: `src-tauri/src/database.rs`, `src-tauri/src/database/**`, `src-tauri/src/db_backup.rs`, `src-tauri/src/db_backup/tests.rs`, `src-tauri/src/app_lock.rs`, `src-tauri/src/db_maintenance/bench.rs`, `src-tauri/src/cli/store.rs`, `src-tauri/src/cli/storage.rs`, `src-tauri/src/file_transfer.rs`, `src-tauri/src/sync_access.rs`, `src-tauri/src/lib.rs` caller paths, tests
- TS: `src/core/lib/db-backup.ts`, `src/features/settings/BackupSection.tsx`, `src/core/lib/vault-sync.ts`, `src/core/store/settingsStore.ts`, tests

- [ ] **Step 1: Add/update failing tests**

In `src-tauri/src/db_backup/tests.rs` add inside an existing test module/top-level test:
```rust
#[test]
fn modu_backup_and_database_names_are_stable() {
    assert_eq!(BACKUP_FORMAT, "modu-backup");
    assert_eq!(BACKUP_EXTENSION, "modu-backup");
    assert_eq!(DB_FILE_NAME, "modu.db");
    assert_eq!(SNAPSHOT_PREFIX, "modu-");
}
```
Update existing `db_backup/tests.rs` expectations for `theorem-backup`/`theorem.db`/`theorem.db.pre-restore`/`theorem-*` snapshots to `modu*` (only the active archive names, keep explicit old-extension rejection tests using `.theorem-backup` strings). In `tests/db-backup-ui.test.tsx` update expected default filename regex `^modu-\d{4}-\d{2}-\d{2}\.modu-backup$`, filter/error text, and `modu` labels. Run from `src-tauri/`: `cargo test --lib db_backup::tests modu_backup_and_database_names_are_stable` and `pnpm test tests/db-backup-ui.test.tsx`  
Expected: FAIL before implementation.

- [ ] **Step 2: Rename Rust DB/backup/vault storage identifiers**

Run in worktree:
```powershell
$rustPersistFiles = git ls-files -- src-tauri/src src-tauri/crates src-tauri/tests | Where-Object { $_ -notmatch 'src-tauri/vendor/' }
Replace-Literals -Paths $rustPersistFiles -Map @{
    'theorem.db.pre-restore' = 'modu.db.pre-restore'
    'theorem.db'             = 'modu.db'
    'theorem-app.lock'       = 'modu-app.lock'
    'theorem-backup'         = 'modu-backup'
    'theorem_sync_provisioned' = 'modu_sync_provisioned'
    'theorem-stardict'       = 'modu-stardict'
    'theorem-tts-cache'      = 'modu-tts-cache'
    'theorem-tts-trim-test'  = 'modu-tts-trim-test'
    'theorem-opds'           = 'modu-opds'
    'theorem-audiobook'      = 'modu-audiobook'
    'theorem-sync-core'      = 'modu-sync-core'
    'theorem-vault'          = 'modu-vault'
    'theorem-article'        = 'modu-article'
    'theorem_atomic_write'   = 'modu_atomic_write'
    'zustand:theorem-'       = 'zustand:modu-'
}
```
Keep `DB_FILE_NAME`/`DB_ENTRY`/`SNAPSHOT_PREFIX` and `BACKUP_FORMAT`/`BACKUP_EXTENSION` values now mapped. In `src-tauri/src/db_backup.rs` test or validation code, ensure old `.theorem-backup` archives are rejected with the new extension; keep an explicit negative test asserting old extension fails.

- [ ] **Step 3: Rename frontend backup and vault guard identifiers**

Run:
```powershell
$tsPersistFiles = @(
  'src/core/lib/db-backup.ts',
  'src/features/settings/BackupSection.tsx',
  'src/core/lib/vault-sync.ts',
  'src/core/store/settingsStore.ts',
  'tests/db-backup-ui.test.tsx',
  'tests/vault-sync.test.ts',
  'tests/vault-preset-golden.test.ts'
)
Replace-Literals -Paths $tsPersistFiles -Map @{
    'theorem-backup'      = 'modu-backup'
    'theorem-highlights.md' = 'modu-highlights.md'
    'theorem-highlights'  = 'modu-highlights'
    'theorem-vocabulary.md' = 'modu-vocabulary.md'
    'theorem-vocabulary'  = 'modu-vocabulary'
}
```
Ensure `db-backup.ts` still has explicit old `.theorem-backup` rejection/error test coverage (keep negative test strings), and `BackupSection.tsx` visible labels show `Modu`.

- [ ] **Step 4: Run targeted tests**

From repo root: `pnpm test tests/db-backup-ui.test.tsx tests/vault-sync.test.ts tests/vault-preset-golden.test.ts tests/diagnostics-logs.test.tsx`  
From `src-tauri/`: `cargo test --lib db_backup::tests`, `cargo test --lib vault_export::tests`, `cargo test --lib app_lock`, `cargo test --test cli`  
Expected: PASS (fix any assertion/fixture to the new names; do not weaken tests).

- [ ] **Step 5: Commit**

```powershell
git add src-tauri/src src-tauri/tests src/core/lib/db-backup.ts src/features/settings/BackupSection.tsx src/core/lib/vault-sync.ts src/core/store/settingsStore.ts tests
git commit -s -m "feat(storage): rename database backup and vault guards to Modu" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 5: Frontend Storage Keys, Events, DOM/CSS, Ink Preview, EPUB/TTS IDs

Maps to OpenSpec 7.5, 8.5 (ink preview), 8.10.

**Files:** `src/**`, `tests/**` (frontend), `scripts/patches/*-runtime.patch` regenerated via script; `src/features/reader/foliate-js-runtime/*`; `tests/fixtures/pdf/src/links-paper.tex` and `page-labels.tex`; `tests/edge-cloudflare-wasm-worker-opfs.test.ts`.

- [ ] **Step 1: Update focused tests first (fail before implementation)**

Update assertions in: `tests/persist-web-indexeddb.test.ts`, `tests/persist-durability.test.ts`, `tests/sync-covers.test.ts`, `tests/sync-per-item-entries.test.ts`, `tests/sync-conflicts-ui.test.tsx`, `tests/catalogs-page.test.tsx`, `tests/settings-shortcuts-tab.test.tsx`, `tests/settings-help.test.tsx`, `tests/settings-library-folders.test.tsx`, `tests/comic-ink-flow.test.tsx`, `tests/pdf-links-lens.test.ts`, `tests/pdf-print.test.ts`, `tests/reading-rhythm.test.ts`, `tests/reminder-delivery-notice.test.tsx`, `tests/db-backup-ui.test.tsx`, `tests/edge-cloudflare-wasm-worker-opfs.test.ts` to expect Modu names listed below. Run `pnpm test tests/persist-web-indexeddb.test.ts tests/comic-ink-flow.test.tsx tests/sync-covers.test.ts tests/pdf-print.test.ts`  
Expected: FAIL before implementation.

- [ ] **Step 2: Apply the full literal rename map to frontend code/tests**

Run:
```powershell
$feFiles = git ls-files -- src tests | Where-Object { $_ -notmatch '^(src/features/reader/foliate-js/|src-tauri/)' }
$map = [ordered]@{
    'theorem-persist' = 'modu-persist'
    'theorem-unload:' = 'modu-unload:'
    'theorem-books' = 'modu-books'
    'theorem-covers' = 'modu-covers'
    'theorem-metadata' = 'modu-metadata'
    'theorem-stardict' = 'modu-stardict'
    'theorem-rss' = 'modu-rss'
    'theorem-library' = 'modu-library'
    'theorem-settings' = 'modu-settings'
    'theorem-opds' = 'modu-opds'
    'theorem-vocabulary' = 'modu-vocabulary'
    'theorem-onboarding-complete' = 'modu-onboarding-complete'
    'theorem-feeds:' = 'modu-feeds:'
    'theorem-discover-recent-searches' = 'modu-discover-recent-searches'
    'theorem-discover-cache' = 'modu-discover-cache'
    'theorem-selected-shelf' = 'modu-selected-shelf'
    'theorem-selection-overlay' = 'modu-selection-overlay'
    'theorem-print-root' = 'modu-print-root'
    'theorem-printing' = 'modu-printing'
    'data-theorem-lens' = 'data-modu-lens'
    'theorem-reader-session' = 'modu-reader-session'
    'theorem-workbench:view-state' = 'modu-workbench:view-state'
    'theorem-opds-offline:' = 'modu-opds-offline:'
    'theorem-announcements-cache' = 'modu-announcements-cache'
    'theorem-announcements:dismissed' = 'modu-announcements:dismissed'
    'theorem:daily-review-state' = 'modu:daily-review-state'
    'theorem:daily-review-changed' = 'modu:daily-review-changed'
    'theorem-dismiss-daily-deck' = 'modu-dismiss-daily-deck'
    'theorem:select-all' = 'modu:select-all'
    'theorem:reminder-configured' = 'modu:reminder-configured'
    'theorem:sync-conflicts' = 'modu:sync-conflicts'
    '__theorem_ink_preview__' = '__modu_ink_preview__'
    'theorem-loader-spin' = 'modu-loader-spin'
    'theorem-comic-strip' = 'modu-comic-strip'
    'theorem-reader-stage-transform' = 'modu-reader-stage-transform'
    '__theorem_selection_attached' = '__modu_selection_attached'
    'theorem-cover' = 'modu-cover'
    'theorem-tts-' = 'modu-tts-'
    'theorem-' = 'modu-'
}
Replace-Literals -Paths $feFiles -Map $map
```
Rename files/symbols:
```powershell
git mv src/ui/TheoremBookCover.tsx src/ui/ModuBookCover.tsx
```
Run:
```powershell
$symbolFiles = git ls-files -- src tests | Where-Object { $_ -notmatch '^(src/features/reader/foliate-js/|src-tauri/)' }
Replace-Literals -Paths $symbolFiles -Map @{
    'TheoremBookCoverProps' = 'ModuBookCoverProps'
    'TheoremBookCover' = 'ModuBookCover'
    'TheoremLens' = 'ModuLens'
    'theorem-core' = 'modu-core'
    'initTheoremCoreWasm' = 'initModuCoreWasm'
}
```
Update `src/features/settings/Settings.tsx` session keys via the map above; also verify `src/core/lib/settings-navigation.ts`, `sync-runtime-state.ts`, `daily-review.ts`, `useDailyGoalReminder.ts`, `SyncConflicts.tsx`, `DiscoverHome.tsx`, `FeedsPage.tsx`, `workbench-state.ts`, `reader-session.ts`, `keyboard-shortcuts.ts`, `epub-write-browser.ts`, `url-safety.ts`, `announcements.ts`, `ImmersionPlayer.ts`, and tests for `__modu_ink_preview__` expected values are updated (`rg -n 'theorem' src tests` must show only allowlisted/negative fixtures).

- [ ] **Step 3: Regenerate foliate runtime patches**

Edit only `src/features/reader/foliate-js-runtime/view.js` and other runtime files for old `Theorem:` comments/DOM names, then run:
```powershell
bash scripts/sync-foliate-js.sh --refresh-patches
pnpm foliate:check
```
Expected: `foliate-js runtime matches submodule + patches` (or equivalent success message). Do not edit `src/features/reader/foliate-js/`.

- [ ] **Step 4: Update fixture text and verify**

Run:
```powershell
$fixtures = @('tests/fixtures/pdf/src/links-paper.tex','tests/fixtures/pdf/src/page-labels.tex')
Replace-Literals -Paths $fixtures -Map @{
  'Theorem Lens' = 'Modu Lens'
  'Theorem Tests' = 'Modu Tests'
  'https://example.org/theorem' = 'https://example.org/modu'
}
```
Ensure `tests/edge-cloudflare-wasm-worker-opfs.test.ts` Markdown text `Visit [Theorem](https://fundaments.work).` → `Visit [Modu](https://fundaments.work).` and expected string accordingly. Run:
`pnpm test tests/persist-web-indexeddb.test.ts tests/comic-ink-flow.test.tsx tests/sync-covers.test.ts tests/pdf-print.test.ts tests/vault-sync.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src tests scripts/patches
git commit -s -m "feat(frontend): rename storage DOM and ink identifiers to Modu" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 6: Sync Protocol, ALPNs, Pairing Salt, Cover Scheme, and Open-Files Event

Maps to OpenSpec 7.3 (remaining), 7.4, 8.8 (pairing salt + event parts).

**Files:** `src-tauri/crates/modu-sync-core/src/sync_protocol.rs`, `src-tauri/src/sync_state.rs`, `src-tauri/src/file_transfer.rs`, `src-tauri/src/sync_access.rs`, `src-tauri/src/cover_protocol.rs`, `src-tauri/src/open_files.rs`, `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `src/App.tsx`, `src/core/lib/storage.ts`, `src/core/lib/url-safety.ts`, tests; `docs/sync.md`/`docs/ARCHITECTURE.md` in Task 10.

- [ ] **Step 1: Update failing tests first**

Update `src-tauri/src/sync_access.rs` tests ALPN strings and `src-tauri/src/sync_state.rs`/`sync_scenarios.rs` expected strings to `modu-*`; add assertions in `src-tauri/src/sync_commands/tests.rs` for `SYNC_PROTOCOL == 6`, ALPN `b"modu-sync/v1"`/`b"modu-file/v1"`, and verification-code salt behavior. Update `tests/sync-covers.test.ts`/`tests/url-safety.test.ts` cover scheme expectations. Run `cargo test --lib sync_access` from `src-tauri/` and `pnpm test tests/sync-covers.test.ts tests/url-safety.test.ts`  
Expected: FAIL before implementation.

- [ ] **Step 2: Implement protocol/wire/runtime renames**

Run:
```powershell
$syncFiles = git ls-files -- src-tauri/src src-tauri/crates src tests | Where-Object { $_ -notmatch '^(src-tauri/vendor/|src/features/reader/foliate-js/)' }
Replace-Literals -Paths $syncFiles -Map @{
    'theorem-sync/v1' = 'modu-sync/v1'
    'theorem-file/v1' = 'modu-file/v1'
    'theorem-pair-code-v1' = 'modu-pair-code-v1'
    'theorem-cover' = 'modu-cover'
    'theorem://open-files' = 'modu://open-files'
}
```
Edit `src-tauri/crates/modu-sync-core/src/sync_protocol.rs`: `pub const SYNC_PROTOCOL: u8 = 5;` → `pub const SYNC_PROTOCOL: u8 = 6;` and update its doc comment with the 6: reason. Edit `tauri.conf.json` CSP: `theorem-cover:`/`http://theorem-cover.localhost`/`https://theorem-cover.localhost` → `modu-cover:*` equivalents (generic map above handles it in tauri.conf.json if included; include `src-tauri/tauri.conf.json` explicitly in `Replace-Literals` path list). Verify `src-tauri/src/lib.rs` uses `cover_protocol::COVER_SCHEME` unchanged symbol; `src/core/lib/storage.ts` convertFileSrc scheme is `modu-cover`; `App.tsx` event string is `modu://open-files`; `open_files.rs` emits same.

- [ ] **Step 3: Update pairing/version copy and verify**

Search `rg -n 'protocol|older version|newer version' src-tauri/src/sync_commands/pairing.rs src-tauri/crates/modu-sync-core/src/sync_protocol.rs`; update version wording if it references 5/Theorem to Modu/protocol 6. Run from `src-tauri/`:
`cargo test --lib sync_access`, `cargo test --lib sync_state`, `cargo test --lib sync_commands`, `cargo test --lib iroh_sync`, `cargo test --lib file_transfer`, `cargo test --lib cover_protocol`, `cargo test --lib open_files`, `cargo test --test cli`  
Expected: PASS.

- [ ] **Step 4: Commit**

```powershell
git add src-tauri src tests
git commit -s -m "feat(sync): bump protocol to 6 with Modu wire and runtime names" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 7: Android Identifiers, Resources, Theme, and JNI

Maps to OpenSpec 7.6, 8.6 (Android), 8.8 (JNI/import dir).

**Files:** `src-tauri/plugins/mobile-folder-scan/**`, `src-tauri/plugins/android-tts-audio/**`, `src-tauri/gen/android/**`, `src-tauri/src/android.rs`, `src-tauri/src/book_import.rs`, `src-tauri/src/import_jobs/mod.rs`, Android tests/manifests/resources.

- [ ] **Step 1: Rename Android identifiers and paths**

Run:
```powershell
git mv src-tauri/gen/android/app/src/main/java/work/fundamentals/theorem/MainActivity.kt src-tauri/gen/android/app/src/main/java/io/github/jeonhae/modu/MainActivity.kt
git mv src-tauri/plugins/mobile-folder-scan/android/src/main/res/drawable/ic_stat_theorem.xml src-tauri/plugins/mobile-folder-scan/android/src/main/res/drawable/ic_stat_modu.xml
```
Ensure parent dirs exist first (`New-Item -ItemType Directory -Force .../io/github/jeonhae/modu`). Run replacements:
```powershell
$androidFiles = git ls-files -- src-tauri/plugins src-tauri/gen src-tauri/src/android.rs src-tauri/src/book_import.rs src-tauri/src/import_jobs
Replace-Literals -Paths $androidFiles -Map @{
  'work.fundamentals.theorem' = 'io.github.jeonhae.modu'
  'work.fundamentals.theorem.ttsaudio' = 'io.github.jeonhae.modu.ttsaudio'
  'work.fundamentals.theorem.libraryscan' = 'io.github.jeonhae.modu.libraryscan'
  'Java_work_fundamentals_theorem_MainActivity_initNdkContext' = 'Java_io_github_jeonhae_modu_MainActivity_initNdkContext'
  'Theme.theorem' = 'Theme.modu'
  'ic_stat_theorem' = 'ic_stat_modu'
  'Downloads/Theorem' = 'Downloads/Modu'
  'Download/Theorem' = 'Download/Modu'
  'Pictures/Theorem' = 'Pictures/Modu'
  'theorem_import' = 'modu_import'
  'theorem_reading_reminder' = 'modu_reading_reminder'
  'theorem-book-imports' = 'modu-book-imports'
  'theorem-1' = 'modu-1'
  'theorem-tts-' = 'modu-tts-'
  'theorem-plugin-' = 'modu-plugin-'
}
```
Edit `MainActivity.kt`: `package work.fundamentals.theorem` → `package io.github.jeonhae.modu` (generic map `work.fundamentals.theorem` handles it). Edit manifest `android:theme="@style/Theme.theorem"` → `Theme.modu`; search for any matching `styles.xml`/resource reference and update or remove/rename consistently (`rg -n 'Theme\\.theorem|Theme\\.modu|theme' src-tauri/gen/android src-tauri/plugins`). Edit `ic_stat_modu.xml`: replace old "T" path with a monochrome Modu silhouette and update comments to `Modu`; update `ReadingReminder.kt` drawable reference to `ic_stat_modu` (generic map). Update plugin Cargo metadata for `android-tts-audio` and `mobile-folder-scan` descriptions/homepage/repository to Modu/`https://github.com/Jeonhae/Modu`.

- [ ] **Step 2: Verify Android-related Rust and structural checks**

Run from `src-tauri/`:
`cargo check --workspace`, `cargo test --lib android`, `cargo test --lib book_import`, `cargo test --lib import_jobs`.  
Run:
```powershell
rg -n 'work\\.fundamentals\\.theorem|work\\.fundaments\\.theorem|Theme\\.theorem|ic_stat_theorem|Downloads/Theorem|Pictures/Theorem|theorem_import|theorem_reading_reminder|theorem-book-imports' src-tauri/plugins src-tauri/gen src-tauri/src/android.rs src-tauri/src/book_import.rs src-tauri/src/import_jobs
```
Expected: no matches.

- [ ] **Step 3: Commit**

```powershell
git add src-tauri/plugins src-tauri/gen src-tauri/src/android.rs src-tauri/src/book_import.rs src-tauri/src/import_jobs
git commit -s -m "feat(android): rename Android package identifiers and resources to Modu" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 8: Packaging, Scripts, Release Workflow, Cloudflare, Vendor, and E2E

Maps to OpenSpec 7.7, 8.6 (packaging), 8.7, 8.14, 8.15.

**Files:** `packaging/**`, `docs/PKGBUILD`, `docs/DISTRIBUTION.md` (doc link sync), `scripts/install-linux.sh`, `scripts/uninstall-linux.sh`, `scripts/check-release-assets.test.mjs`, `scripts/release-target.test.cjs`, `scripts/check-release-assets.*`, `scripts/ci-changes.*`, `scripts/release-tag.test.mjs`, `.github/workflows/release.yml`, `.github/actions/notify-landing/action.yml` (delete), `.github/codeql/*`, `.github/dependabot.yml`, `wrangler.jsonc`, `functions/api/announcements.ts` (delete), `src-tauri/src/cli_install.rs`, `src-tauri/vendor/iroh-mdns-address-lookup/THEOREM.md` → `MODU.md`, `e2e/**`.

- [ ] **Step 1: Rename packaging files/identifiers and scripts**

Run:
```powershell
git mv packaging/homebrew/theorem.rb packaging/homebrew/modu.rb
git mv packaging/linux/work.fundaments.theorem.desktop packaging/linux/io.github.jeonhae.modu.desktop
git mv packaging/linux/work.fundaments.theorem.metainfo.xml packaging/linux/io.github.jeonhae.modu.metainfo.xml
git mv packaging/winget/manifests/f/Fundaments-Work/Theorem packaging/winget/manifests/j/Jeonhae/Modu
git mv src-tauri/vendor/iroh-mdns-address-lookup/THEOREM.md src-tauri/vendor/iroh-mdns-address-lookup/MODU.md
git rm .github/actions/notify-landing/action.yml
git rm functions/api/announcements.ts
$packagingFiles = git ls-files -- packaging docs/PKGBUILD docs/DISTRIBUTION.md scripts .github e2e src-tauri/src/cli_install.rs src-tauri/vendor/iroh-mdns-address-lookup wrangler.jsonc | Where-Object { $_ -notmatch '\\.patch$' }
$keepExternal = '<<<KEEP_THEOREM_NEURAL_VOICE>>>'
Replace-Literals -Paths $packagingFiles -Map ([ordered]@{
  'Theorem Neural Voice' = $keepExternal
  'work.fundamentals.theorem' = 'io.github.jeonhae.modu'
  'work.fundaments.theorem' = 'io.github.jeonhae.modu'
  'Fundaments-Work/Theorem' = 'Jeonhae/Modu'
  'fundaments-work/Theorem' = 'Jeonhae/Modu'
  'Fundaments-Work.Theorem' = 'Jeonhae.Modu'
  'theorem.fundaments.work' = 'github.com/Jeonhae/Modu'
  'theorem-signing-snippet.kts' = 'modu-signing-snippet.kts'
  'theorem-release.jks' = 'modu-release.jks'
  'target/debug/theorem' = 'target/debug/modu'
  'theorem_import' = 'modu_import'
  'THEOREM_' = 'MODU_'
  'Theorem' = 'Modu'
  'theorem' = 'modu'
})
Replace-Literals -Paths $packagingFiles -Map @{ $keepExternal = 'Theorem Neural Voice' }
```
The ordered map protects `Theorem Neural Voice`, third-party names (`Fundaments.work`/`catalog.fundaments.work`/`Fundaments Library`), and attribution, while converting all packaging/script/CI/e2e identifiers including `wrangler.jsonc` (`theorem-app`→`modu-app`), `install-linux.sh` lowercase names, `cli_install.rs`, Arch/Winget/Homebrew/Linux templates, `.SRCINFO`, and `docs/PKGBUILD`. Manually update/finish:
- `.github/workflows/release.yml`: remove `.github/actions/notify-landing` invocation block, remove updater `.sig` verification expectations and `TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)` env references/temp names while retaining platform installer build steps; update release names/notes/artifact tables to Modu/Jeonhae URLs.
- `scripts/check-release-assets.test.mjs`: remove `Theorem.AppImage.sig` expectation and rename Theorem assets to `Modu`; `scripts/release-target.test.cjs`: rename `Theorem_1.6.2...` expectations; add `docs/PKGBUILD`/`packaging/arch/.SRCINFO` map replacements for `theorem-bin`/`theorem` provides/conflicts to `modu-bin`/`modu`, and URLs/artifacts.
- `packaging/linux/io.github.jeonhae.modu.metainfo.xml`: remove the `<screenshots>` block with `raw.githubusercontent.com/Fundaments-Work/Theorem/v1.6.1/docs/screenshots/*.png`; add `<!-- Modu screenshots will be added later. -->`.
- `src-tauri/vendor/iroh-mdns-address-lookup/MODU.md`: replace `# Theorem's local patch` and body references with Modu (generic map handles this); update `AGENTS.md`/`docs/sync.md` references to `MODU.md` in Task 9.
- `e2e/lib/app.mjs` `APP_ID` should already be `io.github.jeonhae.modu` from earlier phase; update comments/env/binary per map; `e2e/specs/reading-rhythm.test.mjs` screenshot name `statistics-share-theorem-footer` → `statistics-share-modu-footer`.

- [ ] **Step 2: Verify packaging/script checks and syntax**

Run:
```powershell
node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs
node --test scripts/check-release-assets.test.mjs scripts/release-target.test.cjs scripts/ci-changes.test.mjs scripts/release-tag.test.mjs
pnpm exec tsc --noEmit -p tsconfig.json
```
Expected: helper/script tests pass (update assertions to Modu where they intentionally assert old names as negative tests only); JSON/YAML/shell syntax valid. Run `git diff --check` expected clean. Search:
`rg -n 'Theorem|theorem' packaging scripts .github wrangler.jsonc functions e2e src-tauri/vendor/iroh-mdns-address-lookup src-tauri/src/cli_install.rs`  
Expected: only preserved upstream/external historical lines permitted by OpenSpec allowlist remain (e.g., `Theorem Neural Voice`, archived negative fixtures, comments updated).

- [ ] **Step 3: Commit**

```powershell
git add packaging docs/PKGBUILD docs/DISTRIBUTION.md scripts .github e2e src-tauri/src/cli_install.rs src-tauri/vendor/iroh-mdns-address-lookup wrangler.jsonc functions
git commit -s -m "feat(release): update packaging CI and e2e for Modu" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 9: Active Documentation, Screenshots, Changelog, and Signing Docs

Maps to OpenSpec 7.8, 7.11, 8.11, 8.12.

**Files:** `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/*.md`, `docs/user/*`, `context.md`, `design.md`, `AGENTS.md`, `CODE_OF_CONDUCT.md`, `index.html`, `ui-gallery.html`, `CHANGELOG.md`, `docs/SIGNING-KEYS.md`; delete `Screenshots/`, `docs/screenshots/`.

- [ ] **Step 1: Replace active docs names with explicit map**

Run:
```powershell
$docFiles = git ls-files -- README.md CONTRIBUTING.md SECURITY.md docs context.md design.md AGENTS.md CODE_OF_CONDUCT.md index.html ui-gallery.html | Where-Object {
    $_ -notmatch '^(docs/plans/|docs/research/|docs/releases/|docs/superpowers/|docs/adr/|docs/screenshots/)'
}
Replace-Literals -Paths $docFiles -Map @{
  'work.fundamentals.theorem' = 'io.github.jeonhae.modu'
  'work.fundaments.theorem' = 'io.github.jeonhae.modu'
  'theorem-backup' = 'modu-backup'
  'theorem.db' = 'modu.db'
  'theorem-app.lock' = 'modu-app.lock'
  'theorem.db.pre-restore' = 'modu.db.pre-restore'
  'theorem-cover' = 'modu-cover'
  'theorem-stardict' = 'modu-stardict'
  'theorem-tts-cache' = 'modu-tts-cache'
  'theorem-unload:' = 'modu-unload:'
  'theorem-persist' = 'modu-persist'
  'theorem-selected-shelf' = 'modu-selected-shelf'
  'theorem-reader-stage-transform' = 'modu-reader-stage-transform'
  'theorem-comic-strip' = 'modu-comic-strip'
  '__theorem_selection_attached' = '__modu_selection_attached'
  'theorem-loader-spin' = 'modu-loader-spin'
  'theorem-highlights' = 'modu-highlights'
  'theorem-vocabulary' = 'modu-vocabulary'
  'theorem-book-highlights' = 'modu-book-highlights'
  'theorem-1' = 'modu-1'
  'THEOREM_' = 'MODU_'
  'theorem-crates' = 'modu-crates'
  'theorem-core' = 'modu-core'
  'theorem-sync-core' = 'modu-sync-core'
  'theorem-bin' = 'modu-bin'
  'theorem.fundaments.work' = 'github.com/Jeonhae/Modu'
  'wasm-bindgen --target web --out-dir ../src/core/wasm --out-name theorem_core' = 'wasm-bindgen --target web --out-dir ../src/core/wasm --out-name modu_core'
  'target/wasm32-unknown-unknown/release/theorem_core.wasm' = 'target/wasm32-unknown-unknown/release/modu_core.wasm'
  'cargo build -p theorem-core' = 'cargo build -p modu-core'
}
```
Protect preserved prose and apply the remaining case-sensitive words across active docs:
```powershell
$keep = [ordered]@{
  '<<<KEEP_BASED_ON>>>' = 'Based on Theorem'
  '<<<KEEP_VOICE>>>' = 'Theorem Neural Voice'
  '<<<KEEP_OLD_DATA>>>' = 'old Theorem data directory'
  '<<<KEEP_UPSTREAM_BASE>>>' = 'upstream base, Theorem'
  '<<<KEEP_UPSTREAM_MARKS>>>' = 'upstream Theorem and Fundaments'
  '<<<KEEP_FUNDAMENTS>>>' = 'Fundaments.work'
  '<<<KEEP_CATALOG>>>' = 'catalog.fundaments.work'
  '<<<KEEP_LIBRARY>>>' = 'Fundaments Library'
}
Replace-Literals -Paths $docFiles -Map $keep
Replace-Literals -Paths $docFiles -Map @{ 'Theorem' = 'Modu'; 'theorem' = 'modu' }
$restore = @{}
foreach ($k in $keep.Keys) { $restore[$keep[$k]] = $k }
Replace-Literals -Paths $docFiles -Map $restore
```
Then targeted edits:
- `docs/user/*`: remove lines containing `../screenshots/` image embeds; update remaining `Theorem` product prose/manual/CLI/download names to Modu/`modu` and `Theorem/` → `Modu/`; `.theorem-export-manifest.json` → `.modu-export-manifest.json`.
- `docs/release.md`: remove/replace screenshot workflow paragraphs referencing `Screenshots/README.md`/`Screenshots/manifest.json`/`fundaments-agent-harness` with a note that screenshots are removed; state Windows local build is current verified target, signing/updater/notify-landing unconfigured.
- `docs/SIGNING-KEYS.md`: replace `~/.tauri/theorem.key` → `~/.tauri/modu.key`, `~/theorem-android.jks` → `~/modu-android.jks`, `theorem-release-key` → `modu-release-key`, `theorem-sign` → `modu-sign`; add clear note Modu keys/secrets are not configured yet; do not read any real key files.
- `AGENTS.md`: `~/.tauri/theorem.key` → `~/.tauri/modu.key`; update `THEOREM.md` reference to `MODU.md`; replace `theorem` CLI examples with `modu`; preserve security instruction.
- `docs/vault-sync.md`: frontmatter examples `type: "theorem-book-highlights"`/`"theorem-vocabulary"` → `"modu-book-highlights"`/`"modu-vocabulary"`; vault folder `Theorem` → `Modu` while noting old `<vault>/Theorem` folders remain untouched.
- `docs/architecture`/`sync`/`persistence`/`modules`: replace remaining `theorem-*` runtime identifiers (`theorem-sync/v1`/`theorem-file/v1`/`theorem-cover://`/`theorem://open-files` etc) with `modu-*` and protocol 6; verify `docs/sync.md`/`docs/ARCHITECTURE.md` refer to `modu-sync/v1`/`modu-file/v1`/`SYNC_PROTOCOL` 6/`modu-pair-code-v1`.
- `docs/discover.md`: update wasm-bindgen command to `cargo build -p modu-core ... --out-name modu_core` and `modu_core.wasm`.
- `docs/DISTRIBUTION.md`/`docs/PKGBUILD`/`packaging/arch/.SRCINFO` references already handled Task 8 (verify).
- `CHANGELOG.md`: amend existing `[Unreleased]` Modu bullet to describe full rename, clean-cut reset of `io.github.jeonhae.modu` (sync identity/pairing loss + re-pair), `.modu-backup`/`modu-backup`, protocol 6/ALPN incompatibility; add a new `[Unreleased]` Changed bullet describing the same full clean-cut rename; keep older released entries untouched.
- `README.md`/`CONTRIBUTING.md`: update remaining `theorem` CLI examples, `.theorem-backup`, `@theorem/*` example, links/names to Modu/`modu`; keep attribution/fork disclaimer. Ensure `README` no stale `Theorem` product text except attribution/third-party references.
- Delete screenshot directories:
```powershell
Remove-Item -Recurse -Force Screenshots, docs/screenshots
```
- Verify `rg -n 'Screenshots/|docs/screenshots' docs README.md CONTRIBUTING.md` returns only non-dangling notes/absent references (e.g., testing-e2e logcat path may remain if not a local link).

- [ ] **Step 2: Verify docs and invariants**

Run:
`pnpm test tests/css-and-startup-rules.test.ts` then `pnpm check:design` (the modu-rebrand-invariants test is updated and run in Task 10).  
Expected: docs syntax/design checks pass; fix any active doc `theorem`/`Screenshots` references found by:
```powershell
rg -n 'Screenshots/|docs/screenshots|theorem-backup|theorem\\.db|theorem-|THEOREM_' README.md CONTRIBUTING.md SECURITY.md docs/*.md docs/user context.md design.md AGENTS.md index.html ui-gallery.html
```
Expected: only preserved exceptions (`Based on Theorem`, `Theorem Neural Voice`, `Fundaments.work`, `catalog.fundaments.work`, `Fundaments Library`, explicit old-data-untouched notes) and verify no `theorem`/`Theorem` active names remain.

- [ ] **Step 3: Commit**

```powershell
git add README.md CONTRIBUTING.md SECURITY.md docs context.md design.md AGENTS.md CODE_OF_CONDUCT.md index.html ui-gallery.html CHANGELOG.md Screenshots docs/screenshots
git commit -s -m "docs(modu): update active docs screenshots and changelog for full rename" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 10: Tests, Fixtures, Invariants, and Audit Allowlist

Maps to OpenSpec 7.9, 8.4, 8.9; remaining comments/tests.

**Files:** `tests/**`, `src-tauri/src/**/tests.rs` or `#[cfg(test)]` modules as needed, `src-tauri/tests/**`, `tests/modu-rebrand-invariants.test.ts`, test fixture text.

- [ ] **Step 1: Update invariant and source-text tests**

Edit `tests/modu-rebrand-invariants.test.ts` replacing old preserved-theorem assertions (e.g. `modu-YYYY-MM-DD.theorem-backup`, `theorem-loader-spin`, `toContain("Based on Theorem by Fundamentals")` stays attribution) with assertions for:
- `Tauri` config still `productName/mainBinaryName === "Modu"`, `identifier === "io.github.jeonhae.modu"`, `upgradeCode === "33ce22ab-c056-58c0-99c4-d51feb817236"`, no updater keys;
- `docs/settings.md` contains `modu-YYYY-MM-DD.modu-backup`, `modu.log`, `modu.db`; no `Support Theorem`, no `Check for Updates`;
- `theme`/backup/docs checks show Modu names; README fork disclaimer/links; icon assets valid; old SVG files absent; screenshots dirs absent (`existsSync(resolve("Screenshots")) === false`, etc.); no old `Theorem` active references outside allowed strings (use explicit allowlist patterns matching design/tasks).
- Update `tests/css-and-startup-rules.test.ts` expectation `expect(css).toContain("modu-loader-spin")`; update any other source-text tests for renamed identifiers (e.g. `tests/edge-cloudflare...` wasm file name/description, `tests/pdf-print`, `tests/library-*`, `tests/sync-*`, `tests/settings-*`).
Run: `pnpm test tests/modu-rebrand-invariants.test.ts tests/css-and-startup-rules.test.ts`  
Expected: PASS after updates; no unrelated assertions weakened.

- [ ] **Step 2: Sweep remaining source comments/fixtures/tests**

Run from repo root:
```powershell
$active = git ls-files -- src src-tauri tests scripts e2e | Where-Object { $_ -notmatch '^(src-tauri/Cargo\\.lock|src-tauri/vendor/|src/features/reader/foliate-js/|src/features/reader/foliate-js-runtime/|docs/)' }
rg -n -i 'theorem' $active
```
Inspect every hit: update source comments, test fixture strings, temp prefixes/test names, `packaging`/`docs` not in this command; preserve only allowlisted negative fixtures (old `<vault>/Theorem` untouched, old `.theorem-backup` rejection), `src-tauri/vendor/iroh-mdns-address-lookup/MODU.md` upstream provenance if intentionally referenced, and external `Theorem Neural Voice`/third-party Fundaments references. Update remaining fixture files (e.g. `tests/fixtures/vault/**/*.md` old `theorem` tags/type values to `modu-*` unless negative legacy test; `tests/fixtures/pdf/src/*.tex` already done; `tests/edge-cloudflare...` done; `tests/fixtures/` any old strings). Ensure comments in `public/reader-theme.css`, `src-tauri/src/http.rs`, `open_files.rs`, `opds_net.rs`, `vault_export.rs`, `announcements.ts`, `open-external-url.ts`, `daily-reminder.ts`, `audiobook-files.ts`, reader lens comments, `src/core/lib/*` are updated to Modu.

- [ ] **Step 3: Add/verify explicit audit allowlist test (OpenSpec 8.4)**

In `tests/modu-rebrand-invariants.test.ts` (or a dedicated Node test file `tests/modu-rebrand-audit.test.ts`) implement a tracked-file scan using `execFileSync("git", ["ls-files"], ...)` (or Node `fs` walk over tracked files) checking active files against the allowlist:
- skip paths matching `^(\.git/|node_modules/|src-tauri/target/|dist/|pnpm-lock\.yaml$|src-tauri/Cargo\.lock$|src/features/reader/foliate-js/)` plus `src-tauri/vendor/iroh-mdns-address-lookup/MODU.md` if provenance exception;
- allowed files/patterns: `LICENSE`, `TRADEMARKS.md`, `CHANGELOG.md` older sections, `docs/plans/`, `docs/research/`, `docs/releases/`, `docs/superpowers/`, `docs/adr/0001-modu-clean-cut-rename.md`, `openspec/`, plus allowlisted strings `Theorem Neural Voice`, `Fundaments.work`, `catalog.fundaments.work`, `Fundaments Library`, attribution strings, and negative-test fixtures (`src-tauri/src/vault_export.rs` legacy folder test and `.theorem-backup` rejection tests, `tests/**` legacy assertions marked by exact paths/strings);
- fail if any other tracked active file contains `theorem` case-insensitively, with the matching file/line in output.
Run `pnpm test tests/modu-rebrand-invariants.test.ts`; adjust only explicit allowlist paths/negative fixture entries, never hide active source files.

- [ ] **Step 4: Commit**

```powershell
git add tests src src-tauri
git commit -s -m "test(modu): update invariants and add explicit rename audit" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 11: One-Time Data Reset and Fresh-State Check

Maps to OpenSpec 7.10.

**Files:** none in repo (user data reset only).

- [ ] **Step 1: Ensure no Modu/dev/test processes are running**

Run: `Get-Process -Name theorem,modu -ErrorAction SilentlyContinue` (and check for running `cargo`, `vite`, `tauri` dev processes you started)  
Expected: no app process from this task; stop only PIDs you started if any.

- [ ] **Step 2: Delete only the Modu dev data directories**

Run:
```powershell
Remove-Item -Recurse -Force "$env:APPDATA\\io.github.jeonhae.modu" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\\io.github.jeonhae.modu" -ErrorAction SilentlyContinue
Test-Path "$env:APPDATA\\io.github.jeonhae.modu"
Test-Path "$env:LOCALAPPDATA\\io.github.jeonhae.modu"
Test-Path "$env:APPDATA\\work.fundamentals.theorem"
```
Expected: first two `False`; old `work.fundamentals.theorem` path still exists/untouched (do not read/delete it).

- [ ] **Step 3: Record reset in final report/CHANGELOG (already documented in Task 9; verify)**

Run: `rg -n 're-pair|protocol 6|clean-cut|modu\\.db' CHANGELOG.md docs/sync.md docs/persistence.md`  
Expected: documentation explains the reset, backup extension/format change, and protocol-6/ALPN re-pair requirement.

---

## Task 12: Full Gates, Windows Build/Smoke, and Final Audit

Maps to OpenSpec 7.12, 8.4.

**Files:** all changed files; no new source edits unless failures require fixes.

- [ ] **Step 1: Install frozen and run frontend gates**

Run in worktree:
```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm check:design
pnpm test
pnpm foliate:check
```
Expected: all pass. If `pnpm-lock.yaml` needs update after package rename, run `pnpm install --lockfile-only` / `pnpm install` and commit the lockfile change only; then re-run `pnpm install --frozen-lockfile`.

- [ ] **Step 2: Run Rust gates**

Run from `src-tauri/`:
```powershell
cargo fmt --check
cargo clippy --all-features --all-targets -- -D warnings
cargo test --workspace --lib --tests
```
Expected: zero diff, zero warnings, all tests pass. Fix implementation/tests properly; never loosen unrelated assertions.

- [ ] **Step 3: Run build and Windows packaging**

Run from worktree root:
```powershell
pnpm build
pnpm tauri build
```
Expected: frontend build passes startup bundle budget; `pnpm tauri build` produces MSI/NSIS and executable `Modu.exe`; verify:
```powershell
Get-ChildItem src-tauri/target/release/bundle/msi, src-tauri/target/release/bundle/nsis | Select-Object FullName
Test-Path src-tauri/target/release/Modu.exe
```
Also check MSI upgrade code via `pnpm tauri inspect wix-upgrade-code` expected `33ce22ab-c056-58c0-99c4-d51feb817236`. If Cargo bin `modu` vs `mainBinaryName: "Modu"` causes a case-insensitive build failure, resolve per spec (documented fallback, do not silently revert rename) and rerun build.

- [ ] **Step 4: CLI and dev/runtime smoke (Windows)**

Run:
```powershell
src-tauri/target/release/Modu.exe --help
src-tauri/target/release/Modu.exe version --json
```
Expected: usage `modu`; version JSON `{"name":"modu","version":"1.6.2"}`. Then run `pnpm dev:tauri` in background, wait for compile/app start (`Modu ready`), verify app process/title `Modu`, `%APPDATA%\io.github.jeonhae.modu\modu.db` + `modu-app.lock` created, `%LOCALAPPDATA%\io.github.jeonhae.modu\logs\modu.log` created, old `work.fundamentals.theorem` untouched; stop only the processes you launched. Report visual/UI checks you actually observed; if you cannot inspect a dialog/link manually, mark it unverified.

- [ ] **Step 5: Final tracked-file audit and report**

Run the audit test/command from Task 10 plus a direct search:
```powershell
rg -n -i 'theorem' --hidden -g '!node_modules/**' -g '!src-tauri/target/**' -g '!.git/**' -g '!dist/**' -g '!pnpm-lock.yaml' -g '!src-tauri/Cargo.lock' -g '!src/features/reader/foliate-js/**' .
```
Inspect every hit against the allowlist and fix any missed active file. Record verification commands/results, remaining risks/unverified platforms (Android/Linux/macOS builds), and confirm task coverage 7.1–7.12 / 8.1–8.15 complete.

- [ ] **Step 6: Final commit(s) and handoff**

Commit any fixes from gates/build as focused commits with `git commit -s` + `Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>`; leave worktree branch ready for user approval to merge to `main`, then remove the worktree/branch only after explicit confirmation per AGENTS.md.

---

## Self-Review Notes

- **Spec coverage:** All phases map to OpenSpec 7.1–7.12 and 8.1–8.15: identity/CLI/WASM (7.1/7.2/8.1/8.5), storage/backup/vault/sync/UI (7.3–7.5/8.2/8.3/8.8/8.10/8.13), Android (7.6/8.6/8.8), packaging/CI/cloud/vendor/e2e (7.7/8.6/8.7/8.14/8.15), docs/screenshots/changelog/signing (7.8/7.11/8.11/8.12), data reset/acceptance/audit (7.9/7.10/7.12/8.4/8.9).
- **No placeholders:** every code-changing step provides exact literal maps, paths, commands, and expected results; replace generated WASM via the pinned wasm-bindgen command.
- **Type/name consistency:** `modu`/`modu_lib`/`modu_core`/`modu_sync_core`/`modu-core`/`modu-sync-core`, `modu.db`/`modu-app.lock`/`modu-backup`/`modu-cover`/`modu-sync/v1`/`modu-file/v1`/`modu-pair-code-v1`, `SYNC_PROTOCOL = 6`, `MODU_*`, `__MODU_*__`, `modu_import`, and `io.github.jeonhae.modu.*` are used consistently across tasks.

# Spec Delta

## Purpose

Defines the independent identity, visible branding, icon pipeline, update and link policy, attribution, complete internal/persisted/sync/platform identifier rename, clean-cut reset policy, and preserved legal/history/external exceptions for the Modu (墨读) secondary-development fork.

## ADDED Requirements

### Requirement: Modu has an independent application identity and data namespace

Modu SHALL use `productName` `Modu`, `mainBinaryName` `Modu`, and Tauri identifier `io.github.jeonhae.modu`, with the CLI resolving the same identifier. Its application data and local WebView/log directories SHALL be keyed by `io.github.jeonhae.modu`; existing Theorem data/local data under `work.fundamentals.theorem` SHALL remain untouched and SHALL NOT be read or migrated automatically.

#### Scenario: Fresh Modu launch uses new data, WebView, and log directories

- **WHEN** Modu launches for the first time
- **THEN** it reads and writes app data under `%APPDATA%\io.github.jeonhae.modu` and uses fresh `%LOCALAPPDATA%\io.github.jeonhae.modu` WebView-profile/log storage (platform equivalents for the new identifier), while the existing `%APPDATA%\work.fundamentals.theorem` and `%LOCALAPPDATA%\work.fundamentals.theorem` data remain unmodified

#### Scenario: Fresh WebView storage does not inherit upstream state

- **WHEN** Modu creates its WebView profile under the new identifier
- **THEN** old localStorage, IndexedDB, session, window state, and log files under `work.fundamentals.theorem` are not loaded into Modu

#### Scenario: Windows installed executables, MSI, and NSIS installers use Modu

- **WHEN** Modu is built and installed on Windows
- **THEN** the installed main executable is `Modu.exe`, both MSI and NSIS installers, Start Menu entries, and install/uninstall paths use Modu, both can coexist with Theorem, the MSI uses the explicit pinned `bundle.windows.wix.upgradeCode` (`33ce22ab-c056-58c0-99c4-d51feb817236`) stable across rebuilds, and NSIS identity isolation comes from `productName`/`publisher`/`identifier`

#### Scenario: GUI and CLI share the new data namespace

- **WHEN** the dev `modu` CLI, the installed `Modu.exe` CLI fast path (e.g. `version`/`--help`/read-only commands), or headless commands run against Modu's default data directory
- **THEN** they use the same `io.github.jeonhae.modu` application data directory as the Modu GUI rather than the old Theorem directory, and CLI usage/name output reports `modu` (including `modu version` and its JSON `name: "modu"`)

#### Scenario: Modu installs independently of Theorem

- **WHEN** Modu and Theorem are both installed on Windows
- **THEN** they have separate install/uninstall identities and can coexist without sharing application data

### Requirement: All user-visible branding uses Modu and 墨读

All active user-visible application surfaces SHALL present Modu, with 墨读 shown in the fixed `Modu · 墨读` lockup where a bilingual brand appears. Surfaces include window/titlebar, Splash, Onboarding, Sidebar, Settings/About, tray, notifications, backup/recovery copy, share cards, default covers, downloads, vault exports, log/template outputs, and secondary visible outputs. Upstream attribution and preserved third-party/external labels are the only allowed exceptions.

#### Scenario: Brand surfaces show Modu instead of Theorem

- **WHEN** a user views the window title, Splash, Onboarding, Sidebar, Settings About, tray, notifications, share cards, or default cover placeholders
- **THEN** they display Modu / `Modu · 墨读` rather than Theorem branding, except for explicit "Based on Theorem" attribution and the MIT license text

#### Scenario: Visible downloads, exports, and vault outputs use Modu naming

- **WHEN** the user saves an exported book, backup, share card, or vault export from Modu
- **THEN** the user-visible folder/file labels (including Android/mobile `Downloads/Modu` messages), share text, backup filename prefix (`modu-YYYY-MM-DD.modu-backup`) and extension (`.modu-backup`), vault export directory, frontmatter type/tags, and export manifest use Modu naming, and existing Theorem vault exports are not modified or deleted

#### Scenario: Secondary visible outputs use Modu branding

- **WHEN** a user sees app-owned feature labels such as `Modu Lens`, tray menu/tooltip labels, sync device names, default comic series metadata, diagnostic/log headings or `modu.log`/`modu-logs-*.zip` export names, backup dialogs/errors or OPML feed titles, generated audiobook metadata, reader window titles, lock/CLI error or startup messages, CLI ASCII banner/help copy, OPDS/sync pairing error messages, migration log lines, Windows installer descriptions, Knap/vault template tags, CLI/TUI copy, or share-card watermarks
- **THEN** those visible strings use Modu branding where user-visible, while only the external Android companion app name `Theorem Neural Voice` and the third-party OPDS title `Fundaments Library` keep their preserved names (all Linux/`cli_install.rs` copy is also updated to Modu)

#### Scenario: Active docs and dev gallery reflect Modu

- **WHEN** active docs (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/reader.md`, `docs/settings.md`, `docs/user/*`, remaining `docs/*.md`, `docs/DISTRIBUTION.md`, `docs/SIGNING-KEYS.md`, `docs/discover.md`, `context.md`, `design.md`, `AGENTS.md`, `CODE_OF_CONDUCT.md`, `ui-gallery.html`, `index.html`) are inspected
- **THEN** they use Modu branding, `modu` identifiers/commands, and `Jeonhae/Modu` links, describe removed update-checks/Support Theorem/upstream announcements as absent, use new Windows log/backup/DB names (`modu.log`, `modu-logs-*.zip`, `modu-YYYY-MM-DD.modu-backup`, `modu.db`), narrow README/SECURITY/CONTRIBUTING public platform claims to Windows current support, note Modu is based on Theorem with other platforms out-of-scope where still applicable, use `Modu Lens` in `docs/reader.md`, set `index.html` JSON-LD `name`/`url` to Modu/`Jeonhae/Modu` and `operatingSystem` to Windows, keep inherited Android/mobile/Unix notes only as marked upstream/out-of-scope behavior, update `docs/SIGNING-KEYS.md` future key/alias examples to `~/.tauri/modu.key`/`~/modu-android.jks`/`modu-release-key`/`modu-sign` while noting Modu signing is not configured, update `AGENTS.md` secret-path example to `~/.tauri/modu.key` without reading keys, update `docs/release.md` to remove references to deleted `Screenshots/README.md`/`Screenshots/manifest.json` and describe removed updater signatures/notify-landing/Modu signing unconfigured with Windows local build as current target, and contain no stale `theorem` CLI/storage/DOM/CSS identifier references outside the preserved exceptions; existing upstream screenshot embed links are removed from `docs/user/*`

### Requirement: The Modu icon replaces all Theorem brand symbols

Modu's icons and brand marks SHALL derive from the tracked square `src-tauri/app-icon.png` (copied from the supplied 500x500 RGBA `modu.png`). Generated OS/PWA/Android icons and in-app brand surfaces SHALL use the Modu mark; old Theorem/Q.E.D. mark files SHALL be removed or unreferenced and SHALL not appear in active branding.

#### Scenario: Desktop and installer icons show the Modu mark

- **WHEN** Modu is built or installed on Windows
- **THEN** the executable, window/taskbar, installer, and uninstaller show the generated Modu icon rather than the old Q.E.D. Theorem icon

#### Scenario: Web/PWA and in-app brand surfaces show the Modu mark

- **WHEN** the built app loads favicon/PWA assets or renders Sidebar, Titlebar, Onboarding, Splash, or About brand surfaces
- **THEN** they use the Modu icon asset and do not display the old Theorem monogram, old SVG icons, or splash emblem

#### Scenario: Release icon generation uses the tracked Modu PNG source

- **WHEN** the release frontend icon generation step runs
- **THEN** it regenerates Modu icons from the tracked square Modu PNG source rather than `public/favicon.svg` carrying the old Theorem mark

#### Scenario: Android notification icon uses the Modu mark

- **WHEN** Android notification resources and references are inspected
- **THEN** the old Theorem "T" status-bar icon is replaced by a monochrome Modu silhouette resource (`ic_stat_modu`) with matching references

### Requirement: Upstream automatic updates are removed and disabled

Modu SHALL remove its active updater integration (including dependencies and lockfile updates), disable automatic update checks, and SHALL NOT generate updater artifacts by default. It SHALL NOT query or download releases from upstream `fundaments-work/Theorem` update endpoints or GitHub Releases API.

#### Scenario: Help page does not check upstream updates

- **WHEN** the user opens Settings Help or searches for update actions in Modu
- **THEN** Modu exposes no update-check/download actions, makes no request to the upstream Theorem updater feed or GitHub Releases API, and does not offer to install a Theorem update

#### Scenario: Local builds do not require upstream updater signing

- **WHEN** a maintainer builds Modu locally for Windows
- **THEN** the build succeeds without upstream updater plugin registration/capabilities, upstream signing keys, or upstream updater artifacts

### Requirement: External project links and upstream support/announcements are separated

Modu's GitHub, Releases, Issues, and repository-facing documentation links SHALL point to `https://github.com/Jeonhae/Modu`. Upstream Support/Buy Me Momo entry points, prompts, and repository funding metadata SHALL be removed or replaced. Upstream remote announcements and cached upstream announcement display SHALL be disabled, and share-card/User-Agent upstream URLs SHALL be replaced with Modu-owned or neutral branding.

#### Scenario: About links open the Modu repository

- **WHEN** the user activates the GitHub, Releases, or Issues link in Settings About/Help
- **THEN** it opens `https://github.com/Jeonhae/Modu` (or its `/releases` or `/issues` path) rather than an upstream Fundamentals Theorem URL

#### Scenario: Repository-facing GitHub files point to Modu

- **WHEN** a contributor or security reporter views `.github/ISSUE_TEMPLATE/*`, `SECURITY.md`, `CONTRIBUTING.md`, or README on GitHub
- **THEN** they present Modu branding, point to `https://github.com/Jeonhae/Modu` (including its discussions, issues, and `/security/advisories/new` path), bug reports use the new Windows log path/`modu.log`/`modu-logs-*.zip` and Windows MSI/NSIS platform options, and README explains Modu is an independent fork using its own name/icon while upstream `TRADEMARKS.md` remains unchanged

#### Scenario: No upstream support or announcement surfaces appear

- **WHEN** the app runs with or without network access or the repository funding metadata is inspected
- **THEN** it does not show a Support Theorem/Buy Me Momo prompt or action, does not link to upstream Foundation support from `.github/FUNDING.yml`, does not fetch remote announcements from `announcements.fundaments.work`, and does not display cached upstream announcements

#### Scenario: Shared content and HTTP contact metadata are rebranded

- **WHEN** Modu creates share content or sends HTTP requests carrying product/contact metadata
- **THEN** the footer/User-Agent uses Modu product token and `github.com/Jeonhae/Modu` instead of `Theorem/` or `theorem.fundaments.work`

### Requirement: Third-party content and MIT attribution are preserved

Modu SHALL keep the third-party Supertonic model and Wiktionary/MDict dictionary download sources and the default `catalog.fundaments.work` OPDS catalog (displayed as `Fundaments Library`) unless separately replaced, and SHALL retain the original MIT `LICENSE` and upstream `TRADEMARKS.md` unchanged with clear attribution to Theorem by Fundamentals and an independent-fork disclaimer.

#### Scenario: Third-party downloads still work

- **WHEN** a user installs a dictionary or downloads neural voice assets in Modu
- **THEN** the existing upstream-hosted asset URLs remain usable until they are intentionally replaced, and the default OPDS catalog keeps its third-party `Fundaments Library` title

#### Scenario: License and origin attribution remain visible

- **WHEN** a user opens About or the repository README/LICENSE/TRADEMARKS
- **THEN** Modu identifies Jeonhae as author/publisher, preserves the MIT license and "Based on Theorem by Fundamentals" attribution, states "Modu is an independent fork, not affiliated with or endorsed by Fundaments", and keeps upstream TRADEMARKS.md unchanged

### Requirement: Publisher metadata and version boundaries are updated consistently

Modu SHALL use `Jeonhae` as author/publisher and include Jeonhae copyright alongside the original Theorem/Fundamentals copyright, while keeping version `1.6.2` for now. About SHALL show `Made by Jeonhae · Based on Theorem by Fundamentals` and the MIT license. Active crate/package descriptions and names SHALL use Modu (`modu`, `modu-core`, `modu-sync-core`).

#### Scenario: Bundle and About metadata show Jeonhae with attribution

- **WHEN** the app bundle metadata or About page is inspected
- **THEN** publisher/author/copyright and product-naming descriptions reflect Jeonhae/Modu, the original Fundamentals attribution remains, the version remains `1.6.2`, and internal package/crate names are `modu`/`modu-core`/`modu-sync-core`

### Requirement: All internal identifiers and persisted/synced contracts use Modu naming

Modu SHALL rename all remaining internal build, CLI, storage, sync, UI-symbol, DOM/CSS, and platform identifiers from `theorem`/`Theorem` to `modu`/`Modu`. No legacy aliases, dual readers, or migration compatibility paths are required under the clean-cut policy chosen for this pre-release fork; all remaining `theorem`-prefixed string literals are in scope unless listed as preserved exceptions or negative-test fixtures.

#### Scenario: Build, package, CLI, and environment names use Modu

- **WHEN** Cargo, pnpm, CLI, WASM build scripts, or tests inspect build and command identities
- **THEN** the Cargo workspace/package/lib/bin names are `modu`/`modu_lib`, crates are `modu-core` and `modu-sync-core` (directories, imports, workspace members/dependencies, lockfile), `package.json` private name is `modu`, tracked WASM artifacts and glue use `modu` naming (`src/core/wasm/modu_core.js`, `.d.ts`, `modu_core_bg.wasm(.d.ts)`, `public/wasm/modu_core_bg.wasm`, rebuilt with `wasm-bindgen --target web --out-dir ../src/core/wasm --out-name modu_core` matching the locked wasm-bindgen version), CLI command is `modu` with `modu version` JSON `name: "modu"`, and all environment variables use `MODU_*` (including `MODU_DATA_DIR`, `MODU_TTS_*`, `MODU_BENCH_DIR`, `MODU_E2E_*`, `MODU_WEBKIT_WORKAROUNDS`, build constants) with no `THEOREM_*` compatibility alias

#### Scenario: Persisted files, backup format, KV keys, and runtime protocols use Modu naming

- **WHEN** Modu opens its database, takes snapshots, restores backups, resolves cover URLs, listens for open-file events, reads/writes KV or cache rows, or writes exported EPUB/article metadata
- **THEN** the names are `modu.db` (including `-wal`/`-shm` and `modu.db.pre-restore`), `modu-app.lock`, `db-snapshots/modu-*`, savepoint `modu_atomic_write`, backup extension `.modu-backup` and format `modu-backup`, cover scheme `modu-cover://` (with matching CSP `modu-cover`), event `modu://open-files`, KV keys `zustand:modu-*`, `modu_sync_provisioned`, `persist:modu-*`, `modu-opds`, dictionary/cache keys `modu-stardict:*` and `modu-tts-cache`, pairing-code domain separator `modu-pair-code-v1`, vault legacy preset/cleanup prefixes `modu-highlights`/`modu-vocabulary`/`modu-highlights.md`, frontend IndexedDB/localStorage/sessionStorage stores and keys including Zustand persist names `modu-library`/`modu-settings`/`modu-rss`/`modu-opds`/`modu-vocabulary`, `modu-persist`/`modu-unload:`/`modu-books`/`modu-covers`/`modu-metadata`/`modu-rss-*`/`modu-stardict`/`modu-selected-shelf`/`modu-onboarding-complete`/`modu-feeds:*`/`modu-discover-recent-searches`/`modu-discover-cache`/`modu-settings:active-tab`/`modu-settings:focus-section`/`modu-announcements-cache`/`modu-announcements:dismissed`/`modu:daily-review-state`/`modu-dismiss-daily-deck`/`modu-reader-session`/`modu-workbench:view-state`/`modu-opds-offline:*`, CustomEvent names `modu:daily-review-changed`/`modu:select-all`/`modu:reminder-configured`/`modu:sync-conflicts`, EPUB item id `modu-cover`, TTS utterance ids `modu-*`/`modu-tts-*`, materialized import dir `modu_import` in Rust and Android, and no old-name fallback reads or renames

#### Scenario: Frontend symbols, DOM/CSS names, and foliate runtime references use Modu naming

- **WHEN** frontend source, tests, and foliate runtime patches are inspected
- **THEN** the identifiers are `ModuBookCover`/`ModuBookCoverProps`, `ModuLens`, `modu-core` bridge/worker helpers (`initModuCoreWasm`, worker paths to `../wasm/modu_core.js` and `/wasm/modu_core_bg.wasm`), build-time globals `__MODU_CORE_WORKER__`/`__MODU_WASM_BYTES__` and ink preview key `__modu_ink_preview__` (including `tests/setup.ts`, `tests/epub-native-entries.test.ts`, `foliate-ink-core.ts`, `tests/comic-ink-flow.test.tsx`, worker setup and foliate view patch), `moduPersistStorage`, DOM/CSS identifiers `modu-loader-spin`, `modu-comic-strip`, `modu-reader-stage-transform`, `modu-selection-overlay`, `modu-print-root`, `modu-printing`, `data-modu-lens`, `__modu_selection_attached`, `db-backup.ts`/`BackupSection.tsx` `.modu-backup`/`modu-backup` UI/filters/errors, plus equivalent renamed files/imports/tests (including `tests/theorem-core.test.ts` → `tests/modu-core.test.ts`); the foliate-js runtime changes are kept in sync through `scripts/sync-foliate-js.sh --refresh-patches` and `pnpm foliate:check` passes without editing the vendored `foliate-js` submodule

#### Scenario: Sync protocol and wire ALPNs are bumped and old peers are rejected

- **WHEN** two Modu devices pair or sync after this change
- **THEN** `SYNC_PROTOCOL` is `6` (up from `5`) in `modu-sync-core`, sync wire ALPN identifiers are `modu-sync/v1` and `modu-file/v1` (with `docs/sync.md` and `docs/ARCHITECTURE.md` updated), pairing-code derivation uses `modu-pair-code-v1` so old pairing codes/QRs are invalid, pairing/version error messages and tests reflect the new protocol, synced KV keys and cover references use Modu naming, and protocol-5/Theorem peers are not treated as compatible

#### Scenario: Android identifiers and paths use Modu naming

- **WHEN** Android plugins, generated Android project, manifests, Kotlin packages, tests, or notification/media paths are inspected
- **THEN** plugin identifiers/namespaces are `io.github.jeonhae.modu.ttsaudio` and `io.github.jeonhae.modu.libraryscan`, the generated Android application package/MainActivity (`src-tauri/gen/android/app/src/main/java/.../MainActivity.kt`), Gradle namespaces, JNI export `Java_io_github_jeonhae_modu_MainActivity_initNdkContext` in `src-tauri/src/android.rs`, and manifest theme (`Theme.theorem` → `Theme.modu` with matching resources) use `io.github.jeonhae.modu`/Modu naming, notification icons use `ic_stat_modu.xml` with a Modu silhouette, media paths use `Downloads/Modu` / `Pictures/Modu`, the materialized import dir is `modu_import` across Rust (`book_import.rs`, `import_jobs/mod.rs`) and Android, and Android prefs/channels/actions/import directories use `modu` naming

### Requirement: Clean-cut reset replaces migration, with preserved legal, historical, and external exceptions

Under clean-cut, Modu SHALL NOT ship migration code for old `theorem*` names or `.theorem-backup` files. Modu development data under `io.github.jeonhae.modu` SHALL be reset once (discarding sync identity/pairing; devices must upgrade to protocol 6 and re-pair). Upstream Theorem data, old `<vault>/Theorem` exports, attribution, historical archives, and external names SHALL stay untouched.

#### Scenario: One-time reset of Modu development data

- **WHEN** the implementation completes the rename and prepares to launch Modu
- **THEN** `%APPDATA%\io.github.jeonhae.modu` and `%LOCALAPPDATA%\io.github.jeonhae.modu` are deleted once (app closed), Modu recreates `modu.db`, `modu-app.lock`, fresh WebView/log state and `modu.log`, while `%APPDATA%\work.fundamentals.theorem` and `%LOCALAPPDATA%\work.fundamentals.theorem` remain untouched; no migration code reads old names or old backup archives, and docs/CHANGELOG state that devices must upgrade to protocol 6 and re-pair

#### Scenario: Non-Windows, packaging, CI, web, and docs surfaces are updated to Modu naming

- **WHEN** `packaging/*`, `scripts/install-linux.sh`, `scripts/uninstall-linux.sh`, release/CI files (`.github/workflows/release.yml`, deleted `.github/actions/notify-landing/action.yml`, `.github/codeql/*`, `.github/dependabot.yml`, release-asset tests/checks), Linux-only `cli_install.rs`, `e2e/`, `wrangler.jsonc`/`functions/`, `src-tauri/vendor/iroh-mdns-address-lookup/MODU.md`, user manual `docs/user/*`, runtime/engineering docs, and `Screenshots/`/`docs/screenshots/` are inspected
- **THEN** they use Modu/`modu`/`Modu_*.exe`/`Jeonhae/Modu` naming and links; packaging IDs/files use `io.github.jeonhae.modu.*`, Linux AppStream metainfo drops upstream `Fundaments-Work/Theorem/.../docs/screenshots` `<screenshots>` URLs (to be replaced with Modu screenshots later), Homebrew `modu.rb`, a Jeonhae Modu Winget namespace, and Arch templates (`packaging/arch/PKGBUILD`, `packaging/arch/.SRCINFO`, `docs/PKGBUILD`) use `modu-bin`, Jeonhae/Modu URLs/artifacts, and `provides/conflicts=('modu')` with `docs/DISTRIBUTION.md` synced; `.github/workflows/release.yml` drops obsolete updater `.sig` verification/`TAURI_SIGNING_*` references and `theorem-*` temp names and the notify-landing invocation while keeping platform installer builds, release-asset checks drop `.sig` expectations, `docs/SIGNING-KEYS.md` notes Modu signing is not yet configured, `wrangler.jsonc` names the worker `modu-app` and `functions/api/announcements.ts` is deleted (keeping `gutenberg.ts`), `THEOREM.md` becomes `MODU.md` with its content and AGENTS.md/docs/sync.md references updated, `Screenshots/` and `docs/screenshots/` are deleted and screenshot embeds removed from `docs/user/*`, with the explicitly preserved exceptions below unchanged

#### Scenario: Changelog and ADR record the clean-cut rename

- **WHEN** `CHANGELOG.md` and `docs/adr/0001-modu-clean-cut-rename.md` are inspected
- **THEN** the existing `[Unreleased]` Modu entry is amended and a new unreleased entry describes the full rename, clean-cut reset (including re-pair note), backup extension/format, and protocol-6/ALPN break; the new ADR records the clean-cut/no-migration rationale and consequences while older CHANGELOG entries remain untouched

#### Scenario: Preserved exceptions remain unchanged

- **WHEN** `LICENSE`, `TRADEMARKS.md`, attribution/copyright strings ("Based on Theorem by Fundamentals", "Based on Theorem, Copyright (c) 2026 Fundamentals", "Made by Jeonhae · Based on Theorem by Fundamentals"), older `CHANGELOG.md` entries, historical archives (`docs/plans/` including non-done files and `2026-11-08-theorem-account-discovery.md`, `docs/research/` including non-done files, `docs/releases/`, `docs/superpowers/`), the external companion app label `Theorem Neural Voice`, third-party `Fundaments.work`/`catalog.fundaments.work`/`Fundaments Library` names, `docs/adr/0001-modu-clean-cut-rename.md`, or OpenSpec change/archive documents (`openspec/`) are inspected
- **THEN** those items keep their original names and attribution, and no other active file is allowed to retain `Theorem`/`theorem` branding or old-name identifiers; negative tests/fixtures that intentionally keep old strings only to assert old `<vault>/Theorem` folders are untouched or old `.theorem-backup` archives are rejected are explicitly whitelisted in the audit; the repo-wide audit scans tracked active sources/docs and excludes `.git`, `node_modules`, `src-tauri/target`, `dist`, and other build/dependency artifacts (lockfiles verified separately)

# Spec Delta

## Purpose

Defines the independent identity, visible branding, icon pipeline, update and link policy, attribution, and preserved internal compatibility boundaries for the Modu (墨读) secondary-development fork.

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
- **THEN** the installed main executable is `Modu.exe`, both MSI and NSIS installers, Start Menu entries, and install/uninstall paths use Modu, both can coexist with Theorem, the MSI uses the explicit pinned `bundle.windows.wix.upgradeCode` stable across rebuilds, and NSIS identity isolation comes from `productName`/`publisher`/`identifier`

#### Scenario: GUI and CLI share the new data namespace

- **WHEN** the dev `theorem` CLI, the installed `Modu.exe` CLI fast path (e.g. `version`/`--help`/read-only commands), or headless commands run against Modu's default data directory
- **THEN** they use the same `io.github.jeonhae.modu` application data directory as the Modu GUI rather than the old Theorem directory, and CLI usage/name output preserves the `theorem` compatibility contract

#### Scenario: Modu installs independently of Theorem

- **WHEN** Modu and Theorem are both installed on Windows
- **THEN** they have separate install/uninstall identities and can coexist without sharing application data

### Requirement: All user-visible branding uses Modu and 墨读

All active user-visible application surfaces SHALL present Modu, with 墨读 shown in the fixed `Modu · 墨读` lockup where a bilingual brand appears. Surfaces include window/titlebar, Splash, Onboarding, Sidebar, Settings/About, tray, notifications, backup/recovery copy, share cards, default covers, downloads, vault exports, log/template outputs, and secondary visible outputs. Upstream attribution and preserved third-party labels are the only allowed exceptions.

#### Scenario: Brand surfaces show Modu instead of Theorem

- **WHEN** a user views the window title, Splash, Onboarding, Sidebar, Settings About, tray, notifications, share cards, or default cover placeholders
- **THEN** they display Modu / `Modu · 墨读` rather than Theorem branding, except for explicit "Based on Theorem" attribution and the MIT license text

#### Scenario: Visible downloads, exports, and vault outputs use Modu naming

- **WHEN** the user saves an exported book, backup, share card, or vault export from Modu
- **THEN** the user-visible folder/file labels, share text, backup filename prefix (`modu-YYYY-MM-DD.theorem-backup`, extension preserved), vault export directory, frontmatter type/tags, and export manifest use Modu naming, and existing Theorem vault exports are not modified or deleted

#### Scenario: Secondary visible outputs use Modu branding

- **WHEN** a user sees app-owned feature labels such as `Modu Lens`, tray menu/tooltip labels, sync device names, default comic series metadata, diagnostic/log headings or `modu.log`/`modu-logs-*.zip` export names, backup dialogs/errors or OPML feed titles, generated audiobook metadata, reader window titles, lock/CLI error or startup messages, CLI ASCII banner/help copy, OPDS/sync pairing error messages, migration log lines, Windows installer descriptions, Knap/vault template tags, CLI/TUI copy, or share-card watermarks
- **THEN** those visible strings use Modu branding where user-visible, while internal compatibility identifiers, Linux-only `cli_install.rs` copy, CLI `theorem version`/JSON `name: "theorem"` output, the external Android companion app name `Theorem Neural Voice`, and the third-party OPDS title `Fundaments Library` keep their preserved names

#### Scenario: Active docs and dev gallery reflect Modu

- **WHEN** active docs (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/reader.md`, `docs/settings.md`, `ui-gallery.html`, `index.html`) are inspected
- **THEN** they use Modu branding and `Jeonhae/Modu` links, describe removed update-checks/Support Theorem/upstream announcements as absent, use new Windows log/backup names, preserve literal `theorem` CLI command and internal `.theorem-backup`/`theorem.db`/DOM/CSS identifiers, narrow README/SECURITY/CONTRIBUTING public platform claims to Windows current support without Linux/macOS/Android install/download instructions or upstream web demo/website/docs links, note Modu is based on Theorem with other platforms out-of-scope, use `Modu Lens` in `docs/reader.md`, set `index.html` JSON-LD `name`/`url` to Modu/`Jeonhae/Modu` and `operatingSystem` to Windows, keep inherited Android/mobile/Unix notes only as marked upstream/out-of-scope behavior, and no longer point to `docs/user`, old install flows, or old screenshots

### Requirement: The Modu icon replaces all Theorem brand symbols

Modu's icon SHALL come from the supplied 500x500 RGBA square `modu.png` asset copied to the tracked square transparent PNG source `src-tauri/app-icon.png`. Generated OS icons, Windows Store icons, favicon/PWA assets, the release-build icon source, and in-app brand surfaces SHALL use the Modu mark; old `public/favicon.svg`, `src-tauri/icons/icon.svg`, root `theorem.svg`, and logo/Q.E.D. marks SHALL be removed or unreferenced and SHALL not appear in active branding.

#### Scenario: Desktop and installer icons show the Modu mark

- **WHEN** Modu is built or installed on Windows
- **THEN** the executable, window/taskbar, installer, and uninstaller show the generated Modu icon rather than the old Q.E.D. Theorem icon

#### Scenario: Web/PWA and in-app brand surfaces show the Modu mark

- **WHEN** the built app loads favicon/PWA assets or renders Sidebar, Titlebar, Onboarding, Splash, or About brand surfaces
- **THEN** they use the Modu icon asset and do not display the old Theorem monogram, old SVG icons, or splash emblem

#### Scenario: Release icon generation uses the tracked Modu PNG source

- **WHEN** the release frontend icon generation step runs
- **THEN** it regenerates Modu icons from the tracked square Modu PNG source rather than `public/favicon.svg` carrying the old Theorem mark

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

Modu SHALL use `Jeonhae` as author/publisher and include Jeonhae copyright alongside the original Theorem/Fundamentals copyright, while keeping version `1.6.2` for now. About SHALL show `Made by Jeonhae · Based on Theorem by Fundamentals` and the MIT license. Active crate/package descriptions naming the product SHALL use Modu while internal crate/package names stay preserved.

#### Scenario: Bundle and About metadata show Jeonhae with attribution

- **WHEN** the app bundle metadata or About page is inspected
- **THEN** publisher/author/copyright and product-naming descriptions reflect Jeonhae/Modu, the original Fundamentals attribution remains, the version remains `1.6.2`, and internal package/crate names remain `theorem`/`theorem-core`/`theorem-sync-core`

### Requirement: Internal low-level compatibility identifiers remain stable

Except for the CLI identifier and the Windows packaged executable name `Modu.exe` via Tauri `mainBinaryName`, Modu SHALL preserve its established internal low-level identifiers, command/database/backup/cover/lock/file names, environment variables, event names, storage/cache keys, CSS names, sync protocol fields, and Android/plugin identifiers under the new application data directory. New branding work SHALL NOT migrate or rename these internal contracts.

#### Scenario: Existing internal contracts remain unchanged

- **WHEN** Modu runs its CLI, opens its database, restores backups, resolves cover URLs, or synchronizes data
- **THEN** preserved names include Cargo package/crates/dev binary and CLI command `theorem` (including `theorem version`/JSON `name: "theorem"`), `package.json` private name `theorem`, `theorem.db`, `.theorem-backup`, `theorem-cover`, `theorem-app.lock`, `theorem-*` storage keys, internal `db-snapshots` prefix `theorem-`, `THEOREM_*` env vars, `theorem://open-files` event, `theorem-stardict:*`/`theorem-tts-cache` keys, internal DOM/CSS names (`theorem-loader-spin`, `theorem-comic-strip`, `theorem-reader-stage-transform`, `__theorem_selection_attached`), sync fields, and Android/plugin identifiers, all keeping their existing behavior under the new data directory

#### Scenario: Historical records and non-Windows/Android assets are not mass-rewritten

- **WHEN** the rebrand updates active user-facing docs and Windows app code
- **THEN** archived OpenSpec changes, release/engineering/historical docs (`docs/release.md`, `docs/android-build.md`, `docs/releases/`, `docs/plans/`, `docs/superpowers/`, remaining `docs/*.md` engineering docs), upstream user manual (`docs/user/`), screenshots (`Screenshots/`, `docs/screenshots/`), repository conduct/context/design/agent docs (`CODE_OF_CONDUCT.md`, `context.md`, root `design.md`, `AGENTS.md`), upstream MIT/trademark attribution, non-Windows release/install scripts (`.github/workflows/release.yml`, `.github/actions/notify-landing/action.yml`, including Linux-only `cli_install.rs` copy), and Android notification/plugin assets (`ic_stat_theorem.xml`, `ReadingReminder.kt`) are not rewritten solely to remove the word Theorem

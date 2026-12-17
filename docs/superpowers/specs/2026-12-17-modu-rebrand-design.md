# Modu Rebrand Design

Date: 2026-12-17

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/modu-rebrand/`

The normative product behavior, proposal, and task breakdown live in the OpenSpec change:

- `openspec/changes/modu-rebrand/proposal.md`
- `openspec/changes/modu-rebrand/specs/modu-identity/spec.md`
- `openspec/changes/modu-rebrand/design.md`
- `openspec/changes/modu-rebrand/tasks.md`

This document captures the approved Superpowers design rationale and planning boundaries and
points to those artifacts rather than duplicating the full specification.

## Context

This repository is a secondary-development fork of Theorem that must ship as an independent
Windows reader named **Modu** (Chinese name **墨读**). The current app still uses upstream Theorem
branding, identifier `work.fundamentals.theorem`, data/local directories under that identifier,
upstream update checks, upstream support/announcement endpoints, and the old Q.E.D. icon.

The current desktop icon source `C:\Users\Jeonhae\Desktop\modu.png` is a 500x500 RGBA square PNG
with transparent corners and a rounded dark tile containing a book/droplet mark. Earlier drafts
described a 586x556 non-square source; the OpenSpec artifacts have been updated to the current
500x500 square source. The release frontend action currently runs
`pnpm tauri icon public/favicon.svg`, so changing only `src-tauri/icons/*` would be overwritten by release builds.

User decisions fixed during review: fresh application identity and data namespace with no data
migration; full visible rebrand including secondary outputs, CLI/TUI, tray, logs, backups, and
vault exports; static `Modu · 墨读` lockup; updates fully removed/disabled; own GitHub repo links;
upstream support/announcements/FUNDING removed; publisher Jeonhae with MIT/Theorem attribution;
version `1.6.2` for now; tracked square PNG icon source; Windows local build/verification target;
non-Windows release scripts, release/engineering/historical docs, `docs/user/`, `Screenshots/`,
and Android notification/plugin assets out of scope.

## Scope

- **Identity and data isolation**: `productName: "Modu"`, `mainBinaryName: "Modu"`,
  `identifier: "io.github.jeonhae.modu"`, CLI `APP_IDENTIFIER` sync, new `%APPDATA%` and
  `%LOCALAPPDATA%` namespaces, fresh WebView2/log dirs, explicit pinned Windows MSI
  `bundle.windows.wix.upgradeCode`. Existing `%APPDATA%\work.fundamentals.theorem` and
  `%LOCALAPPDATA%\work.fundamentals.theorem` remain untouched and unread.
- **Icon and brand assets**: copy the current 500x500 RGBA square `modu.png` to
  `src-tauri/app-icon.png`; generate Tauri icons from it; regenerate public favicon/PWA/social
  assets; remove old `public/favicon.svg`, `src-tauri/icons/icon.svg`, and root `theorem.svg`;
  update CI icon source; replace in-app theorem/Q.E.D. marks with Modu assets.
- **Visible branding, secondary outputs, metadata, docs**: replace active user-visible Theorem
  copy with Modu / `Modu · 墨读`; rename app-owned `Theorem Lens` to `Modu Lens` (including
  `docs/reader.md`); update tray, CLI ASCII banner/help prose, OPDS/pairing errors, migration
  logs, installers, backups/logs/exports, README/SECURITY/CONTRIBUTING/issue templates/docs/
  index/ui-gallery; set metadata to Jeonhae/Modu while retaining MIT and TRADEMARKS.md unchanged.
- **Updater, support, announcements, links**: remove updater plugin/config/capability/dependency
  and Settings update UI; update lockfiles; remove support/Buy Me Momo prompts and FUNDING entry;
  disable remote/cached upstream announcements; point GitHub/Releases/Issues and ShareCard/
  User-Agent to `github.com/Jeonhae/Modu`.
- **Vault/backup naming and compatibility**: Downloads/Modu, backup prefix
  `modu-YYYY-MM-DD.theorem-backup` (extension preserved), vault export `<vault>/Modu`, frontmatter
  `type: modu-*`/`tags: modu`, `.modu-export-manifest.json`; old `<vault>/Theorem` and old
  backups/logs untouched.
- **Internal compatibility**: preserve `theorem` Cargo package/crates/dev binary,
  `package.json` private name `theorem`, CLI command `theorem` (including `theorem version`/JSON
  `name: "theorem"`), `theorem.db`, `.theorem-backup`, `theorem-cover`, `theorem-*` storage keys,
  `theorem-app.lock`, internal `db-snapshots` prefix `theorem-`, `THEOREM_*` env vars,
  `theorem://open-files` event, `theorem-stardict:*`/`theorem-tts-cache` keys, internal DOM/CSS
  names, sync protocol fields, and Android/plugin identifiers. Preserve third-party labels
  `Theorem Neural Voice`, `Fundaments Library`, Supertonic, Wiktionary.
- **Tests and verification**: targeted Vitest/Rust tests, full gates, Windows local build
  (`pnpm tauri build`) and `pnpm dev:tauri` smoke, real Windows WebView2/install checks, minimal
  e2e reference sync (`APP_ID`, backup filename regex, share watermark; e2e not executed on
  Windows).

Not in scope: non-Windows release/install scripts/workflows/actions (`release.yml`,
`notify-landing`, Linux install/uninstall scripts, Linux-only `cli_install.rs` copy),
`docs/release.md`, `docs/android-build.md`, `docs/releases/`, `docs/plans/`,
`docs/superpowers/`, remaining `docs/*.md` engineering docs, `docs/user/`, `Screenshots/`,
`docs/screenshots/`, `CODE_OF_CONDUCT.md`, `context.md`, root `design.md`, `AGENTS.md`, Android
notification/plugin assets (`ic_stat_theorem.xml`, `ReadingReminder.kt`), creating a Chinese UI
locale, migrating old data, or setting up a new signed Modu release/update pipeline.

## Approaches Considered

### A. Phased vertical slices following OpenSpec tasks 1-6 (selected)

Work in a dedicated worktree/branch, implement identity/config first, then icons/assets, visible
copy/metadata/docs, updater/service removal, vault/compat coverage, and finally full verification.
Each phase gets focused tests and atomic conventional commits. Advantages: matches the spec/tasks
one-to-one, keeps review and bisect small, and lets each risk be isolated. Trade-off: more commits
and verification checkpoints.

### B. Parallel split (identity/assets vs copy/docs/tests)

Two parallel tracks could shorten wall-clock time, but `tauri.conf.json`, Settings/UI, tests, and
lockfiles overlap heavily, creating merge conflicts and risking hidden brand strings or keys
changing mid-flight. Rejected.

### C. Big-bang rebrand with final validation

Fewest process steps, but a very large diff is hard to review or bisect, and missed hidden strings
or identifier-dependent paths are expensive to untangle. Rejected.

## Decisions

1. **Application identity**: Set `productName: "Modu"`, `mainBinaryName: "Modu"`,
   `identifier: "io.github.jeonhae.modu"`, main window title `Modu`, version `1.6.2`. Generate/pin an explicit
   stable `bundle.windows.wix.upgradeCode` after changing `productName`. Update CLI
   `APP_IDENTIFIER` and app-id-dependent tests (`tray.rs`, `linux_sandbox.rs`, `supertonic.rs`,
   `epub_parser.rs`, `stardict.rs`, `mdict.rs`, `src-tauri/tests/cli.rs` `APP_ID`, etc.) while
   leaving Linux-only `cli_install.rs` unchanged.
2. **Fresh data/local namespaces**: Rely on Tauri per-identifier dirs for
   `%APPDATA%\io.github.jeonhae.modu` and `%LOCALAPPDATA%\io.github.jeonhae.modu` (`EBWebView`/logs). Do not read,
   modify, or migrate old Theorem dirs.
3. **Windows installers**: Keep MSI + NSIS scope; pin MSI upgradeCode and rely on
   `productName`/`publisher`/`identifier` for NSIS isolation. Verify both installers coexist with
   Theorem and uninstall independently; file-association conflict is expected Windows behavior and
   recorded.
4. **Icon source**: Copy the current 500x500 RGBA square `modu.png` directly to
   `src-tauri/app-icon.png` (no scaling/cropping/padding; no 1024 upscale). Generate
   `src-tauri/icons/*` with `pnpm tauri icon src-tauri/app-icon.png`; regenerate public
   favicon/PWA assets and 1200x630 `public/social-preview.png` with Python/Pillow from the same
   source; remove old SVG/Q.E.D. assets; update CI action icon source.
5. **In-app brand surfaces**: Introduce `ModuLogo`/image asset derived from `app-icon.png` and use
   it in Sidebar, Titlebar, Onboarding, Splash, About; show `Modu · 墨读` lockups in Splash/
   Onboarding/About; audit placeholder covers, CLI card watermark, and
   `resources/notify-success.png`; leave Android notification/plugin assets untouched.
6. **Visible copy and exceptions**: Replace active user-visible copy with Modu / `Modu · 墨读`;
   rename `Theorem Lens` to `Modu Lens` in UI and active docs; update secondary visible outputs
   (User-Agent `Modu/` + `github.com/Jeonhae/Modu`, device fallback `Modu Device`, `Modu Comics`,
   Opus vendor `Modu`, `modu.log`/`modu-logs-*.zip`, reader titles, lock/CLI errors, tray labels,
   CLI ASCII banner/help prose, OPDS/pairing errors, migration logs, installer longDescription,
   OPML title, backup dialogs/errors, Knap tags `modu`, share-card watermarks). Preserve
   `Theorem Neural Voice`, `Fundaments Library`, `theorem version`/JSON `name: "theorem"`, and
   literal internal identifiers.
7. **Export/backup naming and preserved internals**: Use Downloads/Modu,
   `modu-YYYY-MM-DD.theorem-backup` (keep `.theorem-backup`), `<vault>/Modu`, `type: modu-*`/`tags: modu`,
   `.modu-export-manifest.json`. Never delete/modify old Theorem vault folders, old backups, or
   logs. Preserve all internal compatibility names listed in Scope.
8. **Updater/support/announcements/links**: Remove updater config/plugin/capability/dependency
   (`createUpdaterArtifacts: false`), update `pnpm-lock.yaml` and `Cargo.lock`, delete
   `src/core/lib/app-update.ts` and active update UI/tests. Remove Support Theorem/Buy Me Momo
   actions/prompt and `.github/FUNDING.yml` upstream entry/comments. Disable upstream announcement
   fetch and cached upstream announcement display. Repoint Settings/ShareCard/User-Agent links to
   `github.com/Jeonhae/Modu`; keep third-party Supertonic/Wiktionary downloads and default OPDS
   `catalog.fundaments.work` (`Fundaments Library`).
9. **Metadata and attribution**: Update author/publisher/copyright/homepage/repository/bugs,
   `shortDescription`/`longDescription`, and active crate descriptions to Jeonhae/Modu; keep
   package/crate names `theorem`, `theorem-core`, `theorem-sync-core`; keep `LICENSE` and upstream
   `TRADEMARKS.md` unchanged; About/README show
   `Made by Jeonhae · Based on Theorem by Fundamentals` and independent-fork disclaimer; README trademark section explains Modu uses its
   own name/icon and upstream marks belong to their owner.
10. **Docs and GitHub-facing files**: Update README/CONTRIBUTING/SECURITY/issue templates/
    `docs/reader.md`/`docs/settings.md`/`ui-gallery.html`/`index.html`/`.github/FUNDING.yml` and
    add `[Unreleased]` changelog entry. README/SECURITY/CONTRIBUTING narrow public platform claims
    to Windows MSI/NSIS current support, remove Linux/macOS/Android install/download rows, upstream
    web demo/website/docs links, Linux prerequisites/`pnpm package:linux`, mobile support claims,
    old screenshots/`docs/user` links; note Modu is based on Theorem and other platforms are
    out-of-scope. Active docs preserve inherited Android/mobile/Unix notes explicitly marked
    inherited/upstream/out-of-scope (including Android `Downloads/Theorem`). Update
    `index.html` JSON-LD (`name`/`url`/`operatingSystem` Windows) and favicon links.
11. **Implementation workflow**: Work in a dedicated git worktree/branch with its own
    `CARGO_TARGET_DIR`; do not touch unrelated working-tree changes; commit atomically per concern
    with conventional commit messages and DCO/AI co-author lines per repo rules; do not merge to
    `main`, tag, or push without maintainer approval.
12. **Tests**: Add/update focused tests for identity/data dirs, log/backup/vault naming, icon
    presence, disabled updater/support/announcements, links/User-Agent, preserved internals, README/
    GitHub/issue-template/docs metadata, and minimal `e2e/` references; do not weaken unrelated
    assertions.

## Error Handling and Rollback

- Preserve existing typed `AppError` / `Result<T, AppError>` error paths and UI; never branch on
  error message text.
- Backup restore, vault export, path resolution, and icon generation failures keep existing
  semantics; old Theorem data dirs and old `<vault>/Theorem` outputs are never deleted or mutated.
- No schema/sync/protocol migration is involved. Rollback is reverting the rebrand commits; old
  identifier/config/assets can be restored and existing Theorem data remains intact.
- If icon generation or validation fails, stop before committing broken assets and correct the
  source pipeline rather than hand-editing generated outputs out of sync.

## Verification

- Full gates pass: `cargo fmt --check`,
  `cargo clippy --all-features --all-targets -- -D warnings`,
  `cargo test --workspace --lib --tests`, `pnpm install --frozen-lockfile`,
  `pnpm typecheck`, `pnpm check:design`, `pnpm test`, `pnpm build`.
- Windows local build: `pnpm tauri build`, verify `Modu.exe`, MSI + NSIS installers, explicit WiX
  upgradeCode stable across a rebuild, embedded Modu icons, version `1.6.2`, no updater artifacts;
  verify installed `Modu.exe` CLI fast path (`version`/`--help`/read-only data command) matches dev
  `theorem` CLI and uses the new data directory; run `pnpm dev:tauri` smoke.
- Real Windows WebView2/install verification: fresh `%APPDATA%`/`%LOCALAPPDATA%` isolation and old
  dirs untouched; Splash/Onboarding/About/Settings/tray/icons show Modu / `Modu · 墨读`; no
  Support/announcements/update checks/network calls; links to `Jeonhae/Modu`; `modu.log`/rotated
  log zip and Knap tags; `Modu.exe` CLI data dir; vault export/backups new naming with old
  `<vault>/Theorem` untouched; coexistence install/uninstall with Theorem (MSI+NSIS) and file
  association behavior recorded.
- Check generated assets exist/are valid and visually inspect small icon sizes (16/24/32/128/256);
  verify old SVGs/`theorem.svg` are removed/unreferenced; verify README/docs/GitHub cleanup and
  `LICENSE`/`TRADEMARKS.md` unchanged.
- Record checks that cannot run on Windows (non-Windows installers, actual e2e execution, physical
  small-size visual limits if any) explicitly rather than claiming they passed.

## Open Questions

None.

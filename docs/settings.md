# Settings

## Architecture

Settings live in `settingsStore` (Zustand, version 17, persisted). `AppSettings` holds syncable user preferences, divided into sub-stores for logical grouping:

| Sub-store | What it controls |
|-----------|-----------------|
| `ReaderSettings` | Theme, font, layout, margins, zoom, animations, ink colour/width defaults (`blue`, medium), highlight color default (`yellow`) |
| `VocabularySettings` | Toggle vocabulary lookups, pronunciation |
| `TtsSettings` | Voice, speed, enable/disable |
| `VaultIntegrationSettings` | Vault path, auto-export, filenames |
| `DeviceSyncSettings` | Device identity, paired devices, auto-sync |
| Top-level | Theme, library view mode, sort, sidebar, scan folders |

The `AppSettings` type is also used as the Zod schema (`AppSettingsSchema`) for sync validation.

## Settings Page Tabs

The Settings page (`Settings.tsx`) shows General, Dictionary, Devices & Export,
Data & Storage, About and Help. Desktop also shows Shortcuts; phones use a
three-column, two-row grid with every tab visible (inherited upstream/out-of-scope).

### General
- Theme: Light, Dark, System
- Accent color: 8 preset colors
- Reading goals: Daily minutes, yearly books
- Navigation: independent **Show Discover** and **Show Feeds** controls (both on by default). These device-local preferences filter the phone bottom bar and desktop sidebar immediately; the remaining phone tabs share the available space (inherited upstream/out-of-scope). Hidden destinations retain their catalogs, subscriptions and data, and can be restored here. Existing keyboard shortcut numbers remain stable and can still open hidden destinations. Hiding a currently open destination does not interrupt it. Reset settings shows both again.
- Text-to-Speech toggle
- Neural Voice (desktop): Supertonic install status, one-click download of the ~400MB model/runtime/voice bundle with per-file progress, installed size/path, removal — see [tts.md](tts.md)
- Text-to-Speech Engine (Android, inherited upstream/out-of-scope): pick the engine Modu narrates through; recommends the Theorem Neural Voice companion app

### Dictionary
- Installed StarDict dictionaries
- Download dictionaries from GitHub releases
- Dictionary size and import status

### Devices & Export (id: `integrations`)
- **Vault sync**: Path to Obsidian/Logseq vault, auto-export toggle, filenames. Rendered only when `isTauriDesktop()`; on mobile and web (inherited upstream/out-of-scope) the section is hidden and the tab is labelled "Devices"
- **Device sync**: Device identity, QR pair, paired devices list, unpair, auto-sync toggle
- **CLI Setup**: enable/disable the headless `modu` CLI with auto-heal. Hidden inside Flatpak (inherited upstream/out-of-scope), where the symlink would never work — see [plans/done/2026-09-01-headless-cli-architecture.md](plans/done/2026-09-01-headless-cli-architecture.md)

### Data & Storage (id: `storage`)
- Storage statistics (Books, Highlights & Notes, RSS Articles, Offline Dictionaries)
- Library Folders (`LibraryFoldersSection.tsx`): Connect external directory trees on desktop, or on mobile (mobile inherited upstream/out-of-scope), view connected folder book counts, rescan folders for new/modified books, and safely disconnect folders.
- Backup & Restore (`BackupSection.tsx`): Create Backup File (`.modu-backup`, optional dictionaries), Restore from Backup (inspect, confirm, replace, reload), and the automatic database copies with Restore and Delete buttons. Deletion asks for confirmation showing the date, app version and size. It removes only that automatic copy, leaving the live library and other backups in place. Exported `.modu-backup` files are managed through the device's file manager. See [persistence.md](persistence.md#backups-snapshots-and-startup-safety)
- Clear all data (with warning dialog)

### Shortcuts
- Reference list of all keyboard shortcuts (read-only)

### About
- Version info, build stamp, license, "Made by Jeonhae · Based on Theorem by Fundamentals", and a GitHub repository link
- **Build stamp** (`<git hash> · <commit date>`), baked into the binary by
  `src-tauri/build.rs` (`MODU_GIT_HASH` / `MODU_BUILD_DATE`, exposed via
  the `app_build_info` command). Desktop release binaries embed the web UI at
  compile time, so a binary can silently go stale after frontend changes —
  this stamp makes that visible at a glance.

### Help (id: `help`)

- Update checks and upstream announcements are disabled in Modu. The Help tab
  links to the latest release and issue tracker instead of an in-app update
  control; links open externally through the shared URL-safety path. Flatpak
  behavior is inherited upstream/out-of-scope.
- **Report an Issue** opens the project's issue page.
- **Export Logs** (desktop; Android inherited upstream/out-of-scope): saves
  `modu-logs-<date>.zip` with
  the log files and a `diagnostics.txt` (app version, OS, architecture,
  webview version). Built by `export_logs_bundle` in
  `src-tauri/src/diagnostics.rs`; the home folder is written as `~`, and
  nothing else about the device or the library is added. The logs live in the
  platform log folder (`modu.log`, rotated at 2 MB, four old files kept;
  Windows `%LOCALAPPDATA%\io.github.jeonhae.modu\logs`; Linux and macOS paths
  are inherited upstream/out-of-scope). They hold Rust log output
  at info and above (debug under `tauri dev`), every Rust panic, and errors
  caught by the React error boundaries. Never log book text, notes, keys or
  device identifiers: users attach these files to public issues.
- Tauri 2.12.4 `src/ipc/protocol.rs` sends raw responses through its channel
  transport or serializes the byte vector into the JavaScript callback in its
  fallback path. `log-export.ts` accepts both `ArrayBuffer` and `number[]`,
  converting the latter to binary bytes before building the ZIP Blob. Passing
  the array directly to `Blob` writes comma-separated text and corrupts it.
- **Refreshing a locally built binary**: `pnpm build && (cd src-tauri && cargo
  build --release)` re-embeds the current UI into the release binary. CI
  release artifacts remain the canonical install.

## Migration Strategy

Settings have the longest migration chain (v0 → v17). Each migration maps the previous schema to the next. `readerSettings.inkColor`, `readerSettings.inkWidth` and `readerSettings.highlightColor` are optional in `ReaderSettingsSchema` (so older peers may drop the preference without affecting ink or highlight annotations); new stores and migrations default ink to blue, width level 2 (medium) and highlight color to yellow. The pattern:

```typescript
migrate: (persisted, version) => {
    switch (version) {
        case 0: return migrateV0ToV1(persisted);
        case 1: return migrateV1ToV2(persisted);
        // ...
    }
}
```

Visibility lives in persisted store fields `showDiscover` and `showFeeds`, outside
`AppSettings`: it is never included in settings sync and does not advance
`settingsLastModifiedAt`. Existing peers keep the same synced settings format.

Key migrations in history:
- **v16→v17**: Added highlight color default (`yellow`) and preserved independent ink/highlight preferences.
- **v15→v16**: Added ink color/width defaults (`blue`, width 2) and normalized persisted reader settings.
- **v14→v15**: Added device-local Discover/Feeds visibility, defaulting to visible for older stores.
- **v0→v1**: Initial structured settings
- **v0→v4**: Added TTS defaults
- **v4→v5**: Added TTS `speed` default
- **v5→v6**: Added TTS `enabled` default
- **v6→v7**: Added `accentColor`
- **v7→v8**: Added `showDailyHighlight`
- **v8→v9**: Added `speedReadEnabled`
- **v9→v10**: Added goal notifications, reminder times, and sync notification toggles
- **v10→v11**: Added CLI settings (`cli`)

When adding a new setting, the current version should be bumped and a migration written. Old migrations should not be removed — they may be needed if a user upgrades from a very old version.

## Storage Tab

The Data & Storage tab provides insight into what's using disk space. The UI shows rows for:

| Component | Location | How Sized |
|-----------|----------|-----------|
| Books | `book-cache/` directory | `sqlite_get_storage_stats()` walks the directory |
| Highlights & Notes | SQLite `book_annotations` | Row counts / JSON sizes |
| RSS Articles | SQLite / persisted store | Article bodies |
| Offline Dictionaries | `dictionaries/` directory | Directory size |

The underlying `sqlite_get_storage_stats()` also returns `covers` and `blob_store` sizes, but these are not shown in the tab.

## Backup & Restore

`src/features/settings/BackupSection.tsx`, backed by `src/core/lib/db-backup.ts` and the Rust module `db_backup.rs`. In the desktop app; Android and browser behavior is inherited upstream/out-of-scope.

- **Create Backup File** flushes pending writes to `modu.db`, then calls `db_backup_create`. Desktop passes the path from a save dialog (`modu-YYYY-MM-DD.modu-backup`); Android (inherited upstream/out-of-scope) passes none and the file is streamed into Downloads/Modu (`saveFileFromPath` in the folder-scan plugin). The on/off switch beside it adds the `dictionaries/` folder. Progress arrives as `db-backup-progress` events.
- **Restore from Backup** picks a file (Android content URIs are copied to a local file first, inherited upstream/out-of-scope), calls `db_backup_inspect` and shows the manifest in a confirmation dialog. Confirming flushes writes to the current database, suspends persistence (`suspendPersistence`), calls `db_backup_restore`, clears the `modu-unload:` snapshots and reloads the webview. A failure resumes persistence and shows the error.
- **Automatic copies** lists `db_list_snapshots`; Restore goes through the same confirmation and `db_restore_snapshot`.

The old "Create Backup File" wrote a JSON sync bundle with every book and dictionary base64-encoded in memory, ran out of memory on large libraries, and could not be restored. It is gone (`sync-bundle.ts` removed).

## Recovery screen

`src/shell/DatabaseRecovery.tsx`. `main.tsx` calls `db_health_status` (`src/core/lib/db-health.ts`) before rendering; when the startup guard reported `corrupt` or `migration_failed` it suspends persistence and renders this screen instead of the app. It offers each automatic copy, a backup file, and Continue Anyway (`db_health_dismiss`, resume persistence, reload).

The "Clear All Data" button:
1. Shows a confirmation dialog ("This will delete all your books, annotations, settings...")
2. Calls `clearAllApplicationStorage()`, which invokes `sqlite_clear_all_storage` (deletes all SQLite rows + removes `book-cache/`) and `clear_sync_databases` (unconditionally on Tauri)
3. Clears the persisted storage for the settings, library, vocabulary, and rss stores
4. Reloads the app

## Navigation visibility verification

`tests/phone-navigation.test.tsx`, `tests/settings-navigation.test.tsx` and
`tests/settings-migration.test.ts` cover visibility combinations, the Settings
controls, upgrade defaults, reset and rehydration. The real-app scenario
`e2e/specs/navigation-visibility.test.mjs` exercises the same controls at desktop
and phone widths (inherited upstream/out-of-scope) and verifies the hidden destinations stay hidden after restart.

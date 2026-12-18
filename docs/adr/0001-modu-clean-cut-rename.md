# Clean-cut rename from Theorem to Modu

Modu is an unreleased secondary-development fork of Theorem that already moved to its own `io.github.jeonhae.modu` application identity and, during the full rename, will change every remaining internal identifier (`theorem*` → `modu*`) including on-disk files, SQLite keys, the backup format, sync wire ALPNs, and `SYNC_PROTOCOL` (5 → 6). We chose a clean cut over a migration layer: delete the existing Modu development data under `io.github.jeonhae.modu` once, reject old `.theorem-backup` archives and protocol-5 peers, leave upstream Theorem data under `work.fundamentals.theorem` untouched, and keep only legal attribution, historical archives, explicit third-party/external names, and negative-test fixtures that prove old data is untouched or rejected.

## Considered Options

- **Compatibility migration**: rename `theorem.db` → `modu.db` on startup, dual-read old KV keys/cache prefixes, accept old `.theorem-backup` and legacy `theorem-*` vault guards. Rejected because the fork has no released users in the `io.github.jeonhae.modu` namespace, the current development data directory contains no imported books, and the extra compatibility code/tests would outlive its value. Old upstream data under `work.fundamentals.theorem` is not read or migrated either way.
- **Keep internal identifiers**: keep `theorem` for CLI/Cargo/storage/sync and only change visible branding. Rejected because the chosen goal is a complete rename; the costs are absorbed by the clean cut.
- **Keep upstream sync/build aliases**: retain old environment variables, CLI alias, or ALPNs. Rejected to avoid two names for one concept and to make protocol 5/old peers fail explicitly.

## Consequences

- All Modu devices must upgrade together to protocol 6 (`modu-sync/v1`, `modu-file/v1`) and re-pair; deleting `%APPDATA%\io.github.jeonhae.modu` and `%LOCALAPPDATA%\io.github.jeonhae.modu` discards local settings, sync identity, and pairings.
- Old `.theorem-backup` archives and old `theorem*` data inside the Modu namespace are not readable; old `<vault>/Theorem` exports and upstream `%APPDATA%\work.fundamentals.theorem` data remain untouched.
- Future upstream Theorem merges will have a larger conflict surface; the rename is a deliberate, one-time boundary.
- The audit allowlist must include this ADR (it names the old product) and negative tests that intentionally reference old names; no other active file may retain them.

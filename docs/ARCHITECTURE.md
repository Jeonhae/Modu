# Architecture

## High-Level Design

```
┌─────────────────────────────────────────────────────┐
│                    App.tsx                            │
│  ┌──────────┐  ┌──────────┐  ┌────────────────────┐  │
│  │ Sidebar   │  │ Titlebar │  │ Route Switch        │  │
│  │ (desktop) │  │         │  │ (useUIStore driven) │  │
│  └──────────┘  └──────────┘  └────────────────────┘  │
│  ┌──────────┐                          │              │
│  │ BottomNav│                    ┌──────┴──────┐      │
│  │ (phones) │                    │ Lazy routes │      │
│  └──────────┘                    └──────┬──────┘      │
└────────────────────────────────────────┼─────────────┘
                                         │
              ┌──────────────────────────┼──────────────────────────────────────┐
              │         Features         │                                      │
         ┌────┴─────┐ ┌──────┴──────┐ ┌──┴───────┐ ┌────────────┐ ┌───────────┐ │
         │  Reader   │ │  Library    │ │ Discover│ │ Feeds      │ │ Vocabulary│ │
         │ (2 engs)  │ │ (virtual)   │ │ (OPDS)  │ │ (RSS/Atom) │ │ (StarDict)│ │
         └──────────┘ └─────────────┘ └──────────┘ └────────────┘ └───────────┘ │
              │                                                                 │
         ┌────┴─────────────────────────────────────────────────────────────────┘
         │
    ┌────┴────┐
    │  Core    │
    │  Stores  │◄──── Zustand persist ────► SQLite (via Tauri)
    │  Lib     │
    │  Services│
    └─────────┘
         │
    ┌────┴──────────────────┐
    │     Tauri Backend      │
    │  ┌──────┬──────┬────┐  │
    │  │ DB   │ Sync │ TTS│  │
    │  │EPUB  │ File │HTTP│  │
    │  │Parser│Xfer  │    │  │
    │  └──────┴──────┴────┘  │
    └────────────────────────┘
```

## Data Flow

### Book Import → Library → Reader

```
File system          Tauri command            JS import pipeline        Store
  │                     │                         │                     │
  ├─ epub/pdf/... ──► read_file() ──► importBooksIncremental() ───► libraryStore
  │                                          │                            │
  │                                    ┌──────┴──────┐                    │
  │                                    │ contentHash  │                    │
  │                                    │ (SHA-256     │                    │
  │                                    │  dedup)      │                    │
  │                                    │ metadata     │                    │
  │                                    │ extraction   │                    │
  │                                    │ cover        │                    │
  │                                    │ extraction   │                    │
  │                                    └─────────────┘                    │
  │                                                                       │
  │    Later: select book ──► useUIStore.setRoute("reader", bookId)       │
  │                              │                                        │
  │                         Reader.tsx loads book:
  │                           ├─ EPUB/MOBI → FoliateEngine
  │                           └─ PDF       → PDFJsEngine
```

### Sync Data Flow

```
Device A                              Device B
  │                                       │
  │  provisionToIrohDocs()                │
  │  (one doc entry per item, written     │
  │   only when it changed)               │
  │                                       │
  │  book:{id}  collection:{id}  vocab:…  │
  │  annos:{bookId}:  (all of a book's    │
  │   highlights, built in Rust)          │
  │  rss_feed:…  rss_article:…  tomb:…    │
  │                                       │
  │  docsSyncNow(peerDeviceId) ──────────►│
  │  (iroh-docs range reconciliation)     │
  │                                       │
  │◄──── docs-sync-activity (entries) ────│
  │◄──── docs-sync-finished (event) ──────│
  │                                       │
  │  docs_get_changed_entries             │
  │  (every device's copy, newest change  │
  │   by the record's own stamps)         │
  │  native merge (sync_merge.rs)         │
  │   ├─ books, annotations (base stamps) │
  │   └─ deletions → tombstones           │
  │                                       │
  │  Open synced book:                    │
  │  download_book_file(peerId,           │
  │    bookId, destPath) ────────────────►│
  │  (direct-to-disk, no IPC)             │
  │◄──── progress events ────────────────│
  │◄──── OK/ERR (status only) ───────────│
```

### Reader Rendering

```
Reader.tsx
  │
  ├─ Non-PDF (EPUB, MOBI, FB2, CBZ, CBR)
  │   └─ ReaderViewport
  │       └─ useDocumentReader
  │           └─ FoliateEngine
  │               └─ foliate-js view.js (iframed content)
  │                   ├─ paginator.js (CSS grid column layout)
  │                   ├─ epub.js (OPF/spine parsing)
  │                   └─ overlay.js (highlight rendering)
  │
  └─ PDF
      └─ PDFReader (lazy loaded)
          └─ PDFJsEngine
              └─ pdfjs-dist (canvas rendering)
                  ├─ text layer (selection)
                  └─ annotation layer (highlights/drawings)
```

## State Architecture

All state lives in 6 persisted Zustand stores plus the non-persisted `useImportStore`. Each persisted store saves to SQLite via Tauri commands (`sqlite_set_kv` / `sqlite_get_kv` from `database/kv.rs`).

```
uiStore (persisted; partialize: route/book/sidebar)
  ├─ currentRoute, currentBookId
  ├─ sidebarOpen, searchQuery
  ├─ vaultSyncStatus, deviceSyncStatus
  └─ downloadingBookId (set while syncing a book file on-demand)

libraryStore (persisted, version 11)
  ├─ books: Book[]
  ├─ annotations: Annotation[]
  ├─ collections: Collection[]
  └─ deletionTombstones: DeletionTombstone[]

settingsStore (persisted, version 17)
  ├─ settings: AppSettings
  ├─ stats: ReadingStats
  └─ settingsLastModifiedAt: string

vocabularyStore (persisted, version 6)
  ├─ vocabularyTerms: VocabularyTerm[]
  └─ installedDictionaries: InstalledDictionary[]

rssStore (persisted, version 1)
  ├─ feeds: RssFeed[]
  └─ articles: RssArticle[]

opdsStore (persisted, version 5)
  ├─ catalogs: OpdsCatalog[]        (built-ins always present; `auth` is local-only, never synced)
  └─ activeCatalogId: string | null (null = the Discover home)
     // Trail, pages and search state live in useOpdsBrowser, per catalog — not in the store.
```

**Non-persisted / large payloads stored in SQLite or disk directly:**
- `book.locations` — foliate position snapshots (`blob_store`, prefix `locations:{bookId}`)
- Book binary data — materialized to `book-cache/{id}.book` (with empty `books.data` registration stub)
- Book covers — raw bytes + validated MIME in SQLite `covers` served via `modu-cover://`
- StarDict/MDict dictionary files — on disk under `dictionaries/{id}/` (legacy `blob_store` entries auto-migrated)
- Book metadata, annotations, and search — relational SQLite tables (`book_metadata`, `book_annotations`, `books_fts`), queried on demand via `sqliteQueryBooksWindow` and `two_tier_search_books` without a blocking JS FIFO IPC queue.

## Reader Architecture

Two rendering paths converge in `Reader.tsx`:

```
Reader.tsx orchestrates:
  ├─ Book loading (detect format → choose engine)
  ├─ Annotation sync (store ↔ engine ↔ panel)
  ├─ Search (native Rust EPUB `book_search` or PDF.js text layer)
  ├─ Narration (ImmersionPlayer: WSOLA pitch-preserving time-stretching, neural/platform TTS · AudiobookBar: companion audio)
  └─ Navigation state (pagination, position tracking, decoupled stats reads via on-demand store access)

Non-PDF path:
  ReaderViewport → useDocumentReader → FoliateEngine → foliate-js view.js
  (Idempotent selection listeners, bounds-checked spine navigation, zero-delay intra-section flipping)

PDF path:
  PDFReader → PDFJsEngine → pdfjs-dist
  (Persistent page proxy keep window to prevent DOM collapse, PDF.js text-layer search, multi-page prefetching)
```

The foliate-js submodule at `src/features/reader/foliate-js/` is vendored upstream (johnfactotum/foliate-js). We never edit it directly. Instead, `scripts/sync-foliate-js.sh` copies the files we need into `src/features/reader/foliate-js-runtime/` and applies 14 runtime patches (`scripts/patches/*-runtime.patch`). This is where our modifications live.

Key runtime patches applied by `scripts/patches/`:
| Patch | File | What it does |
|-------|------|-------------|
| `view-js-runtime.patch` | `view.js` | Injects `prefetchPromise` for parallel Rust cache, adds lazy zip fallback, validates postMessage source / guards overlays |
| `epub-js-runtime.patch` | `epub.js` | Deduplicates in-flight `loadText` calls and clears `#cache` on `Loader.destroy()` |
| `fixed-layout-js-runtime.patch` | `fixed-layout.js` | Populates `index` on `FixedLayout.getContents()` for EPUB 3 Media Overlays |
| `comic-book-js-runtime.patch` | `comic-book.js` | Clears revoked object URLs on comic destroy |
| `paginator-js-runtime.patch` | `paginator.js` | Uses `overflow: clip` + CSS transforms and zero-dimension guards |
| `dict-js-runtime.patch` | `dict.js` | Adds gzip/dictzip decompression for StarDict dictionary files |

The `scripts/sync-foliate-js.sh` script also replaces the vendored PDF.js import with `pdfjs-dist` from npm and removes unused files (PDF.js vendor, rollup config, etc.).

## Sync Architecture

Protocols, one per concern:

| Protocol | Purpose | Crate |
|----------|---------|-------|
| iroh-docs | CRDT-based structured data sync (books, annotations, settings) | `iroh-docs` |
| iroh-gossip | Live peer discovery and event propagation | `iroh-gossip` |
| iroh-blobs | CRDT entry content storage (for iroh-docs internal use) | `iroh-blobs` |
| iroh-mdns | LAN peer discovery via mDNS | `iroh-mdns-address-lookup` |
| modu-sync/v1 | QUIC ALPN for pairing and peer probing | `sync_state.rs`, `iroh_sync.rs` |
| modu-file/v1 | Custom QUIC protocol for book file transfer (not iroh-blobs) | `file_transfer.rs` |

`SYNC_PROTOCOL` is **6**. The Modu clean-cut rename changed synced KV keys, the pairing-code salt (`modu-pair-code-v1`), cover identifiers (`modu-cover://`) and the wire ALPNs (`modu-sync/v1`, `modu-file/v1`). Protocol 6 is incompatible with protocol 5: pairing requests/responses, peer hellos and stored pairings require an exact protocol 6 match, rejecting protocol 0/5 or newer values with an update-and-re-pair error, and old peers on the pre-rename ALPNs cannot connect at all.

Sync lifecycle (full rules and measurements in [sync.md](sync.md)):
1. **Start**: `iroh_start` initializes iroh endpoint, attaches to docs+gossip+blobs
2. **Pair**: QR code exchange (one-time secret + user approval) → bidirectional key registration → doc import. Unpaired devices reach no protocol but pairing (`sync_access.rs`)
3. **Accept loop**: Subscribes to each paired device's doc, establishes gossip mesh via `doc.start_sync()`
4. **Provision**: one entry per item; annotations as one `annos:{bookId}:` entry per book and device (sync protocol 3; per-annotation `anno:` entries only for older peers). Unchanged entries are never rewritten
5. **Sync**: `docs_sync_now` reconciles with a peer. The round waits 30 s from the last sign of progress (entries arriving, or the peer answering a probe), up to 20 minutes for a large library's first exchange
6. **Merge**: reads take every device's copy of a key and keep the newest change by the record's stamps; the native merge resolves conflicts with base stamps. Deletions are empty entries, protected by a per-device ledger (`sync_deletions.rs`) so an older copy can't bring an item back
7. **Live**: `docs-entry-batch` delivers changes that arrive after a round's read; gossip `NeighborUp` triggers auto-sync
8. **File transfer**: On-demand `download_book_file` writes directly to `book-cache/` from Rust (no IPC), with progress events

## Announcements & Support (removed upstream features)

Modu removes the upstream remote announcements and Buy Me Momo support prompt:

- **Remote announcements**: the Cloudflare Worker endpoint (`functions/api/announcements.ts`), the release notification action/workflow (`notify-landing`) and its landing hook were deleted. `fetchAnnouncements()` in `src/core/lib/announcements.ts` is a no-op returning `[]`, and no `AnnouncementBar` is mounted in `App.tsx`. The zero-HTML parsing helpers and dormant dismissal keys (`modu-announcements-cache`, `modu-announcements:dismissed`) are not fetched at runtime.
- **Support links**: the support prompt, Sponsor/FUNDING config and upstream support URL are not shipped. Settings → About links only to the Modu repository/releases.
- **Zero-HTML Security Invariant**: The renderer still has no HTML sink (`dangerouslySetInnerHTML` is never used). Any remaining announcement parsing tokenizes bodies into structured AST data (`linkifySegments`, `renderInlineBold`) rendered as native React children with automatic JSX escaping; only `https:` URLs are linkified and credentials/dangerous schemes are rejected.
- **Unified Opener Helper**: `openExternalUrl()` delegates to `@tauri-apps/plugin-opener` on native platforms with a standard browser `window.open` fallback.

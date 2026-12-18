use std::path::{Path, PathBuf};

use iroh::endpoint;
use iroh::protocol::ProtocolHandler;
use modu_sync_core::sync_protocol::{PeerHello, SYNC_PROTOCOL};
use tauri::Emitter;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

const FILE_TRANSFER_ALPN: &[u8] = b"modu-file/v1";

pub const ALPN_BYTES: &[u8] = FILE_TRANSFER_ALPN;

const CONNECT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);
const FILE_TRANSFER_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

#[derive(serde::Serialize, Clone)]
struct DownloadProgress {
    book_id: String,
    progress: f64,
    downloaded: u64,
    total: u64,
}

/// A paired device resolved from local pairing metadata.
struct PeerTarget {
    pk: iroh::PublicKey,
    relay_url: String,
    last_ip: String,
    last_port: u16,
    device_id: String,
    protocol: u8,
}

/// Finds a paired device by ID (or its node ID / the only pairing).
async fn resolve_peer(app: &tauri::AppHandle, peer_device_id: &str) -> Result<PeerTarget, String> {
    use crate::sync_state::get_sync_state;

    let sync_state = get_sync_state(app)?;
    let devices = sync_state.transport_state.paired_devices.lock().await;
    let peer = devices
        .get(peer_device_id)
        .or_else(|| {
            devices
                .values()
                .find(|d| d.device_id == peer_device_id || d.iroh_node_id == peer_device_id)
        })
        .or_else(|| {
            if devices.len() == 1 {
                devices.values().next()
            } else {
                None
            }
        })
        .ok_or_else(|| format!("peer '{peer_device_id}' not found among paired devices"))?;
    let pk: iroh::PublicKey = peer
        .iroh_node_id
        .parse()
        .map_err(|e| format!("parse peer key: {e}"))?;
    Ok(PeerTarget {
        pk,
        relay_url: peer.peer_relay_url.clone(),
        last_ip: peer.last_ip.clone(),
        last_port: peer.last_port,
        device_id: peer.device_id.clone(),
        protocol: peer.protocol,
    })
}

/// Opens a book-transfer connection to a resolved paired device.
async fn connect_peer(
    app: &tauri::AppHandle,
    peer: &PeerTarget,
    timeout: std::time::Duration,
) -> Result<endpoint::Connection, String> {
    use crate::sync_state::{get_or_init_iroh, get_sync_state};

    let ep = get_or_init_iroh(app).await?;

    let mut peer_addr = iroh::EndpointAddr::new(peer.pk);

    if !peer.last_ip.is_empty() && peer.last_port > 0 {
        if let Ok(ip) = peer.last_ip.parse::<std::net::IpAddr>() {
            peer_addr = peer_addr.with_ip_addr(std::net::SocketAddr::new(ip, peer.last_port));
        }
    }

    if !peer.relay_url.is_empty() {
        if let Ok(url) = peer.relay_url.parse::<iroh::RelayUrl>() {
            peer_addr = peer_addr.with_relay_url(url);
        }
    }

    let conn = tokio::time::timeout(timeout, ep.endpoint.connect(peer_addr, FILE_TRANSFER_ALPN))
        .await
        .map_err(|_| {
            format!(
                "connect to peer '{}' timed out after {}s",
                peer.device_id,
                timeout.as_secs()
            )
        })?
        .map_err(|e| format!("connect to peer '{}': {e}", peer.device_id))?;

    // Refresh last known IP/port from active connection paths
    let (connected_ip, connected_port) = {
        let paths = conn.paths();
        let mut direct = None;
        for p in paths.iter() {
            if let iroh::TransportAddr::Ip(addr) = p.remote_addr() {
                direct = Some((addr.ip().to_string(), addr.port()));
                break;
            }
        }
        direct.unwrap_or_default()
    };

    if !connected_ip.is_empty() && connected_port > 0 {
        let sync_state = get_sync_state(app)?;
        let mut devices = sync_state.transport_state.paired_devices.lock().await;
        if let Some(peer_entry) = devices
            .get_mut(&peer.device_id)
            .filter(|d| d.last_ip != connected_ip || d.last_port != connected_port)
        {
            peer_entry.last_ip = connected_ip;
            peer_entry.last_port = connected_port;
            let _ = sync_state.transport_state.persist_paired(&devices);
        }
    }

    Ok(conn)
}

/// Whether `conn` was closed by the other device because it does not accept us.
fn refused_by_peer(conn: &endpoint::Connection) -> bool {
    matches!(
        conn.close_reason(),
        Some(endpoint::ConnectionError::ApplicationClosed(close))
            if close.error_code == crate::sync_access::NOT_PAIRED.into()
    )
}

/// Message for a device that refused us: it unpaired this device.
pub const PEER_REMOVED_THIS_DEVICE: &str =
    "The other device has removed this device. Pair them again to sync.";

/// How long a probe waits to connect and be answered: a device that does not
/// answer within this is reported offline (and tried again later).
pub(crate) const PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(6);

/// How long unpairing waits to tell the other device before going ahead
/// (connecting included). One that is offline learns it on its next attempt.
const UNPAIR_NOTICE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

/// Requests that are not book IDs (a book ID never starts with '?').
const HELLO_REQUEST: &str = "?hello";
const LEGACY_PROBE_REQUEST: &str = "?probe";
const UNPAIRED_REQUEST: &str = "?unpaired";
const HELLO_ANSWER: &str = "HELLO ";

fn our_hello(app: &tauri::AppHandle) -> Option<PeerHello> {
    let state = crate::sync_state::get_sync_state(app).ok()?;
    Some(PeerHello {
        name: state.transport_state.device_name(),
        protocol: SYNC_PROTOCOL,
    })
}

/// The other device rejected this one: it was unpaired there. Forget it here
/// too, so it stops being listed and tried. Runs on its own task (it restarts
/// the sync engine, which may be the one serving the caller).
fn forget_device_that_removed_us(app: &tauri::AppHandle, device_id: &str) {
    let app = app.clone();
    let device_id = device_id.to_string();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::sync_state::forget_device_from_peer(&app, &device_id).await {
            log::warn!("[iroh-sync] Could not forget a device that removed this one: {e}");
        }
    });
}

fn emit_presence(app: &tauri::AppHandle, peer: &endpoint::Connection, online: bool) {
    let _ = app.emit(
        "sync-peer-presence",
        serde_json::json!({ "peer": peer.remote_id().to_string(), "online": online }),
    );
}

/// Parses a `HELLO {...}` probe answer, requiring the peer's protocol to be
/// exactly this build's [`SYNC_PROTOCOL`]. An error line or another protocol
/// (including legacy 0 and protocol 5) is rejected, never treated as allowed.
fn parse_peer_hello_answer(answer: &str) -> Result<PeerHello, String> {
    let theirs = answer
        .trim()
        .strip_prefix(HELLO_ANSWER)
        .and_then(|json| serde_json::from_str::<PeerHello>(json).ok())
        .ok_or_else(|| crate::sync_state::incompatible_protocol_error(0))?;
    crate::sync_state::ensure_compatible_peer_protocol(theirs.protocol)?;
    Ok(theirs)
}

/// Checks that a paired device is reachable and still accepts this one, before
/// a sync round. (iroh-docs cannot say: a refused sync and a completed one
/// both end with "Failed to close connection" when the other side hangs up.)
/// The two devices also swap names and protocols ([`PeerHello`]), so a rename
/// on one shows on the other. Only an answer carrying this build's exact sync
/// protocol is compatible; a different protocol or an error line is rejected
/// with an update/re-pair error and never saved. A refusal means this device
/// was removed there, and it is forgotten here too; silence means offline.
pub async fn probe_peer(app: &tauri::AppHandle, peer_device_id: &str) -> Result<(), String> {
    let deadline = tokio::time::Instant::now() + PROBE_TIMEOUT;
    let target = match resolve_peer(app, peer_device_id).await {
        Ok(target) => target,
        Err(e) => {
            emit_presence_by_id(app, peer_device_id, false).await;
            return Err(format!("Peer is offline or unreachable ({e})"));
        }
    };
    if let Err(e) = crate::sync_state::ensure_compatible_stored_protocol(target.protocol) {
        emit_presence_by_id(app, peer_device_id, false).await;
        return Err(e);
    }
    let conn = match connect_peer(app, &target, PROBE_TIMEOUT).await {
        Ok(conn) => conn,
        Err(e) => {
            emit_presence_by_id(app, peer_device_id, false).await;
            return Err(format!("Peer is offline or unreachable ({e})"));
        }
    };
    let hello = our_hello(app)
        .and_then(|h| serde_json::to_string(&h).ok())
        .unwrap_or_default();
    let answered = async {
        let (mut send, recv) = conn.open_bi().await.ok()?;
        send.write_all(format!("{HELLO_REQUEST} {hello}\n").as_bytes())
            .await
            .ok()?;
        send.finish().ok()?;
        let mut line = String::new();
        BufReader::new(recv.take(1024))
            .read_line(&mut line)
            .await
            .ok()?;
        (!line.is_empty()).then_some(line)
    };
    // One budget for connecting and answering, with a little left for the
    // answer when the connection took most of it.
    let answer_by = deadline.max(tokio::time::Instant::now() + std::time::Duration::from_secs(2));
    let answer = tokio::time::timeout_at(answer_by, answered)
        .await
        .ok()
        .flatten();
    if let Some(answer) = answer {
        let theirs = match parse_peer_hello_answer(&answer) {
            Ok(theirs) => theirs,
            Err(e) => {
                emit_presence(app, &conn, false);
                return Err(e);
            }
        };
        if let Err(e) = crate::sync_state::note_peer_hello(app, &target.device_id, &theirs).await {
            emit_presence(app, &conn, false);
            return Err(e);
        }
        emit_presence(app, &conn, true);
        return Ok(());
    }
    if refused_by_peer(&conn) {
        forget_device_that_removed_us(app, &target.device_id);
        return Err(PEER_REMOVED_THIS_DEVICE.to_string());
    }
    emit_presence(app, &conn, false);
    Err("Peer is offline or unreachable".to_string())
}

async fn emit_presence_by_id(app: &tauri::AppHandle, peer_device_id: &str, online: bool) {
    let Ok(state) = crate::sync_state::get_sync_state(app) else {
        return;
    };
    let node = state
        .transport_state
        .paired_devices
        .lock()
        .await
        .get(peer_device_id)
        .map(|d| d.iroh_node_id.clone());
    if let Some(node) = node {
        let _ = app.emit(
            "sync-peer-presence",
            serde_json::json!({ "peer": node, "online": online }),
        );
    }
}

/// Tells a paired device that this one is removing it, so it stops listing
/// this device too. Best effort: an offline device learns it on its next
/// attempt (it is refused, see [`probe_peer`]).
pub async fn notify_unpaired(app: &tauri::AppHandle, peer_device_id: &str) -> bool {
    let told = async {
        let target = resolve_peer(app, peer_device_id).await.ok()?;
        let conn = connect_peer(app, &target, UNPAIR_NOTICE_TIMEOUT)
            .await
            .ok()?;
        let (mut send, recv) = conn.open_bi().await.ok()?;
        send.write_all(format!("{UNPAIRED_REQUEST}\n").as_bytes())
            .await
            .ok()?;
        send.finish().ok()?;
        let mut line = String::new();
        BufReader::new(recv.take(256))
            .read_line(&mut line)
            .await
            .ok()?;
        Some(line.starts_with("OK"))
    };
    tokio::time::timeout(UNPAIR_NOTICE_TIMEOUT, told)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
}

async fn connect_and_request(
    app: &tauri::AppHandle,
    peer_device_id: &str,
    book_id: &str,
) -> Result<(tokio::io::BufReader<iroh::endpoint::RecvStream>, u64), String> {
    let target = resolve_peer(app, peer_device_id).await?;
    crate::sync_state::ensure_compatible_stored_protocol(target.protocol)?;
    let conn = connect_peer(app, &target, CONNECT_TIMEOUT).await?;
    let conn = &conn;
    let (mut send, recv) = tokio::time::timeout(CONNECT_TIMEOUT, conn.open_bi())
        .await
        .map_err(|_| "open bi timed out".to_string())?
        .map_err(|e| format!("open bi: {e}"))?;

    let clean_book_id = book_id.trim();
    let request = format!("{}\n", clean_book_id);
    send.write_all(request.as_bytes())
        .await
        .map_err(|e| format!("send: {e}"))?;
    send.finish().map_err(|e| format!("finish: {e}"))?;
    drop(send);

    let mut reader = BufReader::new(recv);
    let mut status_line = String::new();
    let read = tokio::time::timeout(FILE_TRANSFER_TIMEOUT, reader.read_line(&mut status_line))
        .await
        .map_err(|_| "read status timed out".to_string())?;
    if read.is_err() && refused_by_peer(conn) {
        forget_device_that_removed_us(app, &target.device_id);
        return Err(PEER_REMOVED_THIS_DEVICE.to_string());
    }
    read.map_err(|e| format!("read status: {e}"))?;
    let status_line = status_line.trim();

    if let Some(size_str) = status_line.strip_prefix("OK ") {
        let size: u64 = size_str
            .parse()
            .map_err(|_| format!("invalid size: {size_str}"))?;
        Ok((reader, size))
    } else if let Some(err_msg) = status_line.strip_prefix("ERR ") {
        Err(format!("peer error: {err_msg}"))
    } else {
        Err(format!("unexpected response: {status_line}"))
    }
}

#[derive(Clone)]
pub struct FileTransferHandler {
    pub data_dir: PathBuf,
    /// Its allowlist is checked again here, behind the endpoint's gate,
    /// before any file is read; its paired devices learn names and removals.
    pub state: std::sync::Arc<crate::sync_state::SyncTransportState>,
}

impl std::fmt::Debug for FileTransferHandler {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FileTransferHandler").finish()
    }
}

enum BookSource {
    File(tokio::fs::File, u64),
    Memory(Vec<u8>),
}

enum ResolvedBook {
    Path(PathBuf),
    Memory(Vec<u8>),
}

enum BookLookup {
    Found(Option<Vec<u8>>, Vec<PathBuf>),
    Deleted,
}

impl FileTransferHandler {
    fn open_read_db(data_dir: &Path) -> Result<rusqlite::Connection, String> {
        let db_path = data_dir.join("modu.db");
        let conn = rusqlite::Connection::open_with_flags(
            &db_path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| format!("open db: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )
        .map_err(|e| format!("pragma: {e}"))?;
        Ok(conn)
    }

    fn normalize_candidate_path(p_str: &str, data_dir: &Path) -> Vec<PathBuf> {
        let mut results = Vec::new();
        let trimmed = p_str.trim();
        if trimmed.is_empty() || trimmed.starts_with("idb://") {
            return results;
        }

        // Handle sqlite://<id>
        if let Some(sqlite_id) = trimmed.strip_prefix("sqlite://") {
            results.push(
                data_dir
                    .join("book-cache")
                    .join(format!("{sqlite_id}.book")),
            );
            results.push(data_dir.join("book-cache").join(sqlite_id));
            return results;
        }

        let mut clean_str = trimmed;
        if let Some(stripped) = clean_str.strip_prefix("file://") {
            clean_str = stripped;
        }

        let decoded = percent_encoding::percent_decode_str(clean_str)
            .decode_utf8_lossy()
            .to_string();

        let variants = if decoded != clean_str {
            vec![decoded, clean_str.to_string()]
        } else {
            vec![clean_str.to_string()]
        };

        for s in variants {
            // Windows file:///C:/path leaves /C:/path
            let s_trimmed = if s.len() >= 3 && s.starts_with('/') && s.chars().nth(2) == Some(':') {
                &s[1..]
            } else {
                &s
            };

            let pb = PathBuf::from(s_trimmed);
            if pb.is_absolute() {
                results.push(pb);
            } else {
                results.push(data_dir.join(&pb));
                results.push(pb);
            }
        }

        results
    }

    fn find_in_db(data_dir: &Path, book_id: &str) -> BookLookup {
        let conn = match Self::open_read_db(data_dir) {
            Ok(c) => c,
            Err(_) => return BookLookup::Found(None, Vec::new()),
        };

        // 0. Check deletion tombstones first
        if let Ok(mut stmt) =
            conn.prepare("SELECT value FROM kv_store WHERE key = 'deletion_tombstones'")
        {
            if let Ok(val) = stmt.query_row([], |row| row.get::<_, String>(0)) {
                if let Ok(tombstones) = serde_json::from_str::<Vec<serde_json::Value>>(&val) {
                    for ts in tombstones {
                        let id = ts
                            .get("entityId")
                            .or_else(|| ts.get("id"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let entity_type =
                            ts.get("entityType").and_then(|v| v.as_str()).unwrap_or("");
                        if id == book_id && (entity_type.is_empty() || entity_type == "book") {
                            return BookLookup::Deleted;
                        }
                    }
                }
            }
        }

        let mut data = None;
        let mut paths = Vec::new();

        // Check deletion tombstones in library state
        if let Ok(mut stmt) = conn.prepare(
            "SELECT value FROM kv_store WHERE key IN ('zustand:modu-library', 'persist:modu-library') OR key LIKE '%modu-library'"
        ) {
            let rows = stmt.query_map([], |row| row.get::<_, String>(0));
            if let Ok(rows) = rows {
                for row in rows.flatten() {
                    if let Ok(lib_val) = serde_json::from_str::<serde_json::Value>(&row) {
                        if let Some(ts_arr) = lib_val
                            .pointer("/state/deletionTombstones")
                            .and_then(|t| t.as_array())
                            .or_else(|| lib_val.get("deletionTombstones").and_then(|t| t.as_array()))
                        {
                            for ts in ts_arr {
                                let id = ts
                                    .get("entityId")
                                    .or_else(|| ts.get("id"))
                                    .and_then(|v| v.as_str());
                                let entity_type =
                                    ts.get("entityType").and_then(|v| v.as_str()).unwrap_or("");
                                if id == Some(book_id)
                                    && (entity_type.is_empty() || entity_type == "book")
                                {
                                    return BookLookup::Deleted;
                                }
                            }
                        }

                        let candidate_arrays: Vec<&Vec<serde_json::Value>> = vec![
                            lib_val.pointer("/state/books").and_then(|b| b.as_array()),
                            lib_val.get("books").and_then(|b| b.as_array()),
                            lib_val.pointer("/state/recentBooksCache").and_then(|b| b.as_array()),
                            lib_val.get("recentBooksCache").and_then(|b| b.as_array()),
                        ]
                        .into_iter()
                        .flatten()
                        .collect();

                        for arr in candidate_arrays {
                            for b in arr {
                                let id_match = b.get("id").and_then(|v| v.as_str()) == Some(book_id);
                                let content_match = b.get("contentHash").and_then(|v| v.as_str()) == Some(book_id);
                                let blob_match = b.get("blobHash").and_then(|v| v.as_str()) == Some(book_id);

                                if id_match || content_match || blob_match {
                                    for key in &["filePath", "file_path", "storagePath", "storage_path"] {
                                        if let Some(p_str) = b.get(*key).and_then(|v| v.as_str()) {
                                            paths.extend(Self::normalize_candidate_path(p_str, data_dir));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // 1. Check books.data BLOB
        if let Ok(mut stmt) =
            conn.prepare("SELECT data FROM books WHERE id = ?1 AND length(data) > 0")
        {
            if let Ok(blob) =
                stmt.query_row(rusqlite::params![book_id], |row| row.get::<_, Vec<u8>>(0))
            {
                if !blob.is_empty() {
                    data = Some(blob);
                }
            }
        }

        // 2. Check book_metadata table
        if let Ok(mut stmt) =
            conn.prepare("SELECT metadata_json FROM book_metadata WHERE book_id = ?1")
        {
            if let Ok(meta_str) =
                stmt.query_row(rusqlite::params![book_id], |row| row.get::<_, String>(0))
            {
                if let Ok(meta_val) = serde_json::from_str::<serde_json::Value>(&meta_str) {
                    for key in &["filePath", "file_path", "storagePath", "storage_path"] {
                        if let Some(p_str) = meta_val.get(*key).and_then(|v| v.as_str()) {
                            paths.extend(Self::normalize_candidate_path(p_str, data_dir));
                        }
                    }
                }
            }
        }

        BookLookup::Found(data, paths)
    }

    /// Finds the file to send for `book_id`. The ID must look like a book ID,
    /// and every path, whether in `book-cache` or recorded in the library,
    /// passes [`servable_book_path`]: a request can only ever return a book.
    ///
    /// [`servable_book_path`]: crate::sync_access::servable_book_path
    fn resolve_book(data_dir: &Path, book_id: &str) -> Result<ResolvedBook, String> {
        use crate::sync_access::{is_valid_book_id, servable_book_path};

        if !is_valid_book_id(book_id) {
            return Err("invalid book id".to_string());
        }

        let db_lookup = Self::find_in_db(data_dir, book_id);
        if matches!(db_lookup, BookLookup::Deleted) {
            return Err(format!(
                "PEER_BOOK_DELETED: book '{book_id}' has been deleted on this device"
            ));
        }

        let cache_dir = data_dir.join("book-cache");
        let mut candidates = vec![
            cache_dir.join(format!("{book_id}.book")),
            cache_dir.join(book_id),
        ];
        // Also {book_id}.epub, {book_id}.pdf, ...
        let prefix = format!("{book_id}.");
        if let Ok(entries) = std::fs::read_dir(&cache_dir) {
            for entry in entries.flatten() {
                if entry.file_name().to_string_lossy().starts_with(&prefix) {
                    candidates.push(entry.path());
                }
            }
        }
        for candidate in &candidates {
            if let Some(path) = servable_book_path(candidate, data_dir) {
                return Ok(ResolvedBook::Path(path));
            }
        }

        match db_lookup {
            BookLookup::Deleted => unreachable!(),
            BookLookup::Found(Some(data), _) if !data.is_empty() => Ok(ResolvedBook::Memory(data)),
            BookLookup::Found(_, paths) => paths
                .iter()
                .find_map(|p| servable_book_path(p, data_dir))
                .map(ResolvedBook::Path)
                .ok_or_else(|| {
                    format!("book '{book_id}' not found in book-cache, sqlite blob, or referenced file paths")
                }),
        }
    }

    async fn locate_book(data_dir: &Path, book_id: &str) -> Result<BookSource, String> {
        let dir = data_dir.to_path_buf();
        let id = book_id.trim().to_string();
        let resolved = tokio::task::spawn_blocking(move || Self::resolve_book(&dir, &id))
            .await
            .map_err(|e| format!("spawn_blocking: {e}"))??;
        match resolved {
            ResolvedBook::Memory(data) => Ok(BookSource::Memory(data)),
            ResolvedBook::Path(path) => {
                let file = tokio::fs::File::open(&path)
                    .await
                    .map_err(|e| format!("open book file: {e}"))?;
                let len = file
                    .metadata()
                    .await
                    .map_err(|e| format!("stat book file: {e}"))?
                    .len();
                Ok(BookSource::File(file, len))
            }
        }
    }
}

async fn paired_for_node<R: tauri::Runtime>(
    state: &crate::sync_state::SyncTransportState<R>,
    node: &iroh::PublicKey,
) -> Option<(String, u8)> {
    let node = node.to_string();
    state
        .paired_devices
        .lock()
        .await
        .values()
        .find(|d| d.iroh_node_id == node)
        .map(|d| (d.device_id.clone(), d.protocol))
}

/// Handles an incoming peer hello: rejects a stored pairing or advertised
/// protocol that is not [`SYNC_PROTOCOL`] before saving anything, and only
/// then returns this device's hello.
async fn answer_hello<R: tauri::Runtime>(
    state: &crate::sync_state::SyncTransportState<R>,
    node: &iroh::PublicKey,
    hello: &PeerHello,
) -> Result<PeerHello, String> {
    if let Some((device_id, protocol)) = paired_for_node(state, node).await {
        crate::sync_state::ensure_compatible_stored_protocol(protocol)?;
        crate::sync_state::note_peer_hello_in_state(state, &device_id, hello).await?;
    } else {
        crate::sync_state::ensure_compatible_peer_protocol(hello.protocol)?;
    }
    Ok(PeerHello {
        name: state.device_name(),
        protocol: SYNC_PROTOCOL,
    })
}

impl FileTransferHandler {
    async fn device_id_of(&self, node: &iroh::PublicKey) -> Option<String> {
        paired_for_node(&self.state, node).await.map(|(id, _)| id)
    }

    /// The other device unpaired this one: forget it here too.
    async fn forget_remote(&self, node: &iroh::PublicKey) {
        if let Some(device_id) = self.device_id_of(node).await {
            forget_device_that_removed_us(&self.state.app_handle, &device_id);
        }
    }
}

impl ProtocolHandler for FileTransferHandler {
    async fn accept(&self, conn: endpoint::Connection) -> Result<(), iroh::protocol::AcceptError> {
        if !self.state.allowlist.is_allowed(&conn.remote_id()) {
            conn.close(crate::sync_access::NOT_PAIRED.into(), b"not paired");
            return Ok(());
        }
        loop {
            let (mut send, mut recv) = match conn.accept_bi().await {
                Ok(s) => s,
                Err(_) => break,
            };

            // A book ID is under 200 bytes; never buffer an endless line.
            let mut reader = BufReader::new((&mut recv).take(512));
            let mut line = String::new();
            let request =
                match tokio::time::timeout(CONNECT_TIMEOUT, reader.read_line(&mut line)).await {
                    Ok(Ok(0)) | Ok(Err(_)) | Err(_) => break,
                    Ok(Ok(_)) => line.trim().to_string(),
                };

            if request == UNPAIRED_REQUEST {
                let _ = tokio::io::AsyncWriteExt::write_all(&mut send, b"OK\n").await;
                let _ = send.finish();
                // Let the answer leave before the engine restarts.
                let _ =
                    tokio::time::timeout(std::time::Duration::from_secs(2), send.stopped()).await;
                self.forget_remote(&conn.remote_id()).await;
                break;
            }
            if let Some((_, protocol)) = paired_for_node(&self.state, &conn.remote_id()).await {
                if let Err(e) = crate::sync_state::ensure_compatible_stored_protocol(protocol) {
                    let msg = format!("ERR {e}\n");
                    let _ = tokio::io::AsyncWriteExt::write_all(&mut send, msg.as_bytes()).await;
                    let _ = send.finish();
                    break;
                }
            }
            if request == LEGACY_PROBE_REQUEST {
                let msg = format!(
                    "ERR {}\n",
                    crate::sync_state::incompatible_protocol_error(0)
                );
                let _ = tokio::io::AsyncWriteExt::write_all(&mut send, msg.as_bytes()).await;
                let _ = send.finish();
                break;
            }
            if let Some(json) = request.strip_prefix(HELLO_REQUEST) {
                let theirs = match serde_json::from_str::<PeerHello>(json.trim()) {
                    Ok(theirs) => theirs,
                    Err(_) => {
                        let msg = format!(
                            "ERR {}\n",
                            crate::sync_state::incompatible_protocol_error(0)
                        );
                        let _ =
                            tokio::io::AsyncWriteExt::write_all(&mut send, msg.as_bytes()).await;
                        let _ = send.finish();
                        break;
                    }
                };
                let ours = match answer_hello(&self.state, &conn.remote_id(), &theirs).await {
                    Ok(ours) => ours,
                    Err(e) => {
                        let msg = format!("ERR {e}\n");
                        let _ =
                            tokio::io::AsyncWriteExt::write_all(&mut send, msg.as_bytes()).await;
                        let _ = send.finish();
                        break;
                    }
                };
                let answer = format!(
                    "{HELLO_ANSWER}{}\n",
                    serde_json::to_string(&ours).unwrap_or_default()
                );
                let _ = tokio::io::AsyncWriteExt::write_all(&mut send, answer.as_bytes()).await;
                let _ = send.finish();
                continue;
            }

            log::debug!("[file-transfer] Incoming request for book '{request}'");
            let result = Self::locate_book(&self.data_dir, &request).await;

            match result {
                Ok(BookSource::File(mut file, len)) => {
                    log::debug!("[file-transfer] Serving book '{request}' from file ({len} bytes)");
                    let header = format!("OK {}\n", len);
                    let _ = tokio::io::AsyncWriteExt::write_all(&mut send, header.as_bytes()).await;
                    let _ = tokio::io::copy(&mut file, &mut send).await;
                    let _ = send.finish();
                }
                Ok(BookSource::Memory(data)) => {
                    log::debug!(
                        "[file-transfer] Serving book '{request}' from memory ({} bytes)",
                        data.len()
                    );
                    let header = format!("OK {}\n", data.len());
                    let _ = tokio::io::AsyncWriteExt::write_all(&mut send, header.as_bytes()).await;
                    let _ = tokio::io::AsyncWriteExt::write_all(&mut send, &data).await;
                    let _ = send.finish();
                }
                Err(e) => {
                    log::warn!("[file-transfer] Failed to locate book '{request}': {e}");
                    let msg = format!("ERR {}\n", e);
                    let _ = tokio::io::AsyncWriteExt::write_all(&mut send, msg.as_bytes()).await;
                    let _ = send.finish();
                }
            }
        }
        Ok(())
    }
}

/// The largest book a peer may send (comics can be large; nothing is this big).
/// `u64`: 4 GiB does not fit in `usize` on 32-bit Android (armv7, x86).
const MAX_BOOK_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Downloads a book from a peer into `book-cache/{book_id}.book` and returns
/// that path. The path is derived here from a validated ID, never passed in,
/// so a synced book ID cannot direct the download elsewhere.
#[tauri::command]
pub async fn download_book_file(
    app: tauri::AppHandle,
    peer_device_id: String,
    book_id: String,
) -> Result<String, crate::error::AppError> {
    if !crate::sync_access::is_valid_book_id(&book_id) {
        return Err(crate::error::AppError::invalid_input("invalid book id"));
    }
    let dest = crate::database::materialized_book_path(&app, &book_id)
        .map_err(crate::error::AppError::invalid_input)?;
    let (mut reader, size) = connect_and_request(&app, &peer_device_id, &book_id)
        .await
        .map_err(|e| {
            if e.contains("PEER_BOOK_DELETED") {
                crate::error::AppError::not_found(e)
            } else {
                crate::error::AppError::network(e)
            }
        })?;
    if size > MAX_BOOK_BYTES {
        return Err(crate::error::AppError::invalid_input(format!(
            "peer offered a {size}-byte file; refusing"
        )));
    }
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| crate::error::AppError::io(format!("create dir: {e}")))?;
    }

    let tmp_dest = dest.with_extension("download.tmp");
    let mut file = tokio::fs::File::create(&tmp_dest)
        .await
        .map_err(|e| crate::error::AppError::io(format!("create tmp file: {e}")))?;

    let total: u64 = size;
    let mut remaining: u64 = total;
    let mut downloaded: u64 = 0;
    let mut buf = vec![0u8; 1_048_576];
    let book_id_for_emit = book_id.clone();
    let mut last_emitted_pct = -1i32;

    if total > 0 {
        let _ = app.emit(
            "download-progress",
            DownloadProgress {
                book_id: book_id_for_emit.clone(),
                progress: 0.0,
                downloaded: 0,
                total,
            },
        );
    }

    while remaining > 0 {
        let to_read = remaining.min(buf.len() as u64) as usize;
        let read_res = tokio::time::timeout(
            FILE_TRANSFER_TIMEOUT,
            reader.read_exact(&mut buf[..to_read]),
        )
        .await;

        let n = match read_res {
            Ok(Ok(n)) => n,
            Ok(Err(e)) => {
                let _ = tokio::fs::remove_file(&tmp_dest).await;
                return Err(crate::error::AppError::network(format!("read chunk: {e}")));
            }
            Err(_) => {
                let _ = tokio::fs::remove_file(&tmp_dest).await;
                return Err(crate::error::AppError::network("read chunk timed out"));
            }
        };

        if let Err(e) = tokio::io::AsyncWriteExt::write_all(&mut file, &buf[..n]).await {
            let _ = tokio::fs::remove_file(&tmp_dest).await;
            return Err(crate::error::AppError::io(format!("write chunk: {e}")));
        }

        downloaded += n as u64;
        remaining -= n as u64;
        if total > 0 {
            let pct = ((downloaded as f64 / total as f64) * 100.0) as i32;
            if pct != last_emitted_pct {
                last_emitted_pct = pct;
                let _ = app.emit(
                    "download-progress",
                    DownloadProgress {
                        book_id: book_id_for_emit.clone(),
                        progress: (downloaded as f64 / total as f64) * 100.0,
                        downloaded,
                        total,
                    },
                );
            }
        }
    }

    tokio::io::AsyncWriteExt::flush(&mut file)
        .await
        .map_err(|e| crate::error::AppError::io(format!("flush file: {e}")))?;
    drop(file);

    tokio::fs::rename(&tmp_dest, &dest)
        .await
        .map_err(|e| crate::error::AppError::io(format!("rename to final dest: {e}")))?;

    Ok(dest.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::{sqlite_set_kv_inner, DataStore};
    use modu_sync_core::sync_protocol::PairedDevice;
    use std::collections::HashMap;
    use std::sync::atomic::AtomicU64;
    use std::sync::Arc;
    use tokio::sync::Mutex;

    #[test]
    fn file_transfer_alpn_names_modu_transfer() {
        assert_eq!(FILE_TRANSFER_ALPN, b"modu-file/v1");
        assert_eq!(ALPN_BYTES, FILE_TRANSFER_ALPN);
    }

    #[test]
    fn probe_hello_requires_current_protocol() {
        let ok = parse_peer_hello_answer(r#"HELLO {"name":"Phone","protocol":6}"#).unwrap();
        assert_eq!(ok.name, "Phone");
        assert_eq!(ok.protocol, SYNC_PROTOCOL);
        for (answer, expected) in [
            (
                r#"HELLO {"name":"Old","protocol":5}"#,
                "older version of Modu",
            ),
            (r#"HELLO {"name":"Legacy"}"#, "older version of Modu"),
            (
                r#"HELLO {"name":"Future","protocol":7}"#,
                "newer version of Modu",
            ),
            ("ERR incompatible", "older version of Modu"),
        ] {
            let err = parse_peer_hello_answer(answer).unwrap_err();
            assert!(err.contains(expected), "{answer}: {err}");
        }
    }

    fn hello_state(
        protocol: u8,
        node: &iroh::PublicKey,
    ) -> (
        tauri::App<tauri::test::MockRuntime>,
        tempfile::TempDir,
        Arc<crate::sync_state::SyncTransportState<tauri::test::MockRuntime>>,
    ) {
        let app = tauri::test::mock_app();
        let dir = tempfile::tempdir().unwrap();
        let mut devices = HashMap::new();
        devices.insert(
            "peer".to_string(),
            PairedDevice {
                device_id: "peer".into(),
                device_name: "Peer".into(),
                iroh_node_id: node.to_string(),
                last_ip: String::new(),
                last_port: 0,
                paired_at: "0Z".into(),
                last_sync_at: None,
                fingerprint: String::new(),
                peer_relay_url: String::new(),
                sync_doc_id: String::new(),
                sync_doc_ticket: String::new(),
                protocol,
            },
        );
        let state = Arc::new(crate::sync_state::SyncTransportState {
            app_handle: app.handle().clone(),
            device_id: "this-device".into(),
            fingerprint: String::new(),
            device_name: std::sync::RwLock::new("Here".into()),
            app_data_dir: dir.path().to_path_buf(),
            paired_devices: Mutex::new(devices),
            docs_api: Mutex::new(None),
            docs_generation: AtomicU64::new(0),
            allowlist: Arc::new(crate::sync_access::PeerAllowlist::default()),
            pairing: Default::default(),
            pairing_confirms: Default::default(),
        });
        (app, dir, state)
    }

    #[tokio::test]
    async fn incompatible_hello_is_rejected_and_not_saved() {
        let peer_key = iroh::SecretKey::from_bytes(&[3; 32]).public();

        // A protocol-5 hello against a protocol-6 pairing is refused.
        let (_app, dir, state) = hello_state(SYNC_PROTOCOL, &peer_key);
        let err = answer_hello(
            &state,
            &peer_key,
            &PeerHello {
                name: "Old".into(),
                protocol: 5,
            },
        )
        .await
        .unwrap_err();
        assert!(err.contains("older version of Modu"), "{err}");
        {
            let devices = state.paired_devices.lock().await;
            let stored = devices.get("peer").unwrap();
            assert_eq!(stored.protocol, SYNC_PROTOCOL);
            assert_eq!(stored.device_name, "Peer");
        }
        assert!(!dir.path().join("sync-paired-devices.json").exists());

        // A stale paired record with an older protocol is never upgraded.
        let (_app2, dir2, stale) = hello_state(5, &peer_key);
        let err = answer_hello(
            &stale,
            &peer_key,
            &PeerHello {
                name: "New".into(),
                protocol: SYNC_PROTOCOL,
            },
        )
        .await
        .unwrap_err();
        assert!(err.contains("incompatible version of Modu"), "{err}");
        assert_eq!(
            stale
                .paired_devices
                .lock()
                .await
                .get("peer")
                .unwrap()
                .protocol,
            5
        );
        assert!(!dir2.path().join("sync-paired-devices.json").exists());

        // Protocol 6 still works and saves the rename.
        let (_app3, dir3, current) = hello_state(SYNC_PROTOCOL, &peer_key);
        let ours = answer_hello(
            &current,
            &peer_key,
            &PeerHello {
                name: "Renamed".into(),
                protocol: SYNC_PROTOCOL,
            },
        )
        .await
        .unwrap();
        assert_eq!(ours.protocol, SYNC_PROTOCOL);
        assert_eq!(ours.name, "Here");
        {
            let devices = current.paired_devices.lock().await;
            let stored = devices.get("peer").unwrap();
            assert_eq!(stored.device_name, "Renamed");
            assert_eq!(stored.protocol, SYNC_PROTOCOL);
        }
        assert!(dir3.path().join("sync-paired-devices.json").exists());
    }

    #[test]
    fn resolve_book_rejects_deleted_book_even_with_leftover_book_cache_file() {
        for key in [
            "zustand:modu-library",
            "persist:modu-library",
            "other:modu-library",
        ] {
            let dir = tempfile::tempdir().unwrap();
            let db_dir = dir.path();
            crate::database::run_startup_migrations_in(db_dir).unwrap();
            let store = DataStore::open(db_dir).unwrap();
            store
                .with_connection(|conn| {
                    sqlite_set_kv_inner(
                        conn,
                        key,
                        r#"{"state":{"deletionTombstones":[{"entityId":"deleted-book","entityType":"book","deletedAt":"2026-01-01T00:00:00Z"}]}}"#,
                    )
                })
                .unwrap();
            drop(store);

            let cache = db_dir.join("book-cache");
            std::fs::create_dir_all(&cache).unwrap();
            std::fs::write(cache.join("deleted-book.book"), b"stale book bytes").unwrap();

            let err = match FileTransferHandler::resolve_book(db_dir, "deleted-book") {
                Ok(_) => panic!("deleted book with stale cache file must not be served"),
                Err(e) => e,
            };
            assert!(
                err.contains("PEER_BOOK_DELETED"),
                "unexpected error for deleted book under {key}: {err}"
            );
        }
    }
}

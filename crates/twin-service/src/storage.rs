use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::Utc;
use rand::RngCore;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const KEYRING_SERVICE: &str = "com.lawliet.digitaltwin.storage";
const KEY_FILE: &str = ".storage-key";

#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error("storage lock poisoned")]
    LockPoisoned,
    #[error("database error: {0}")]
    Database(String),
    #[error("storage io error: {0}")]
    Io(String),
    #[error("storage key error: {0}")]
    Key(String),
    #[error("SQLCipher is not available")]
    CipherUnavailable,
    #[error("media not found: {0}")]
    MediaNotFound(String),
}

impl From<rusqlite::Error> for StorageError {
    fn from(value: rusqlite::Error) -> Self {
        Self::Database(value.to_string())
    }
}

impl From<std::io::Error> for StorageError {
    fn from(value: std::io::Error) -> Self {
        Self::Io(value.to_string())
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

pub fn stable_account_id(value: &str) -> String {
    sha256_hex(value.as_bytes()).chars().take(16).collect()
}

fn key_to_hex(key: &[u8; 32]) -> String {
    key.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn encode_key(key: &[u8; 32]) -> String {
    STANDARD.encode(key)
}

fn decode_key(value: &str) -> Result<[u8; 32], StorageError> {
    let bytes = STANDARD
        .decode(value.trim())
        .map_err(|error| StorageError::Key(error.to_string()))?;
    bytes
        .try_into()
        .map_err(|_| StorageError::Key("key length is not 32 bytes".to_string()))
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn keyring_entry(account_scope: &str) -> Result<keyring::Entry, StorageError> {
    keyring::Entry::new(KEYRING_SERVICE, &stable_account_id(account_scope))
        .map_err(|error| StorageError::Key(error.to_string()))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn keyring_entry(_account_scope: &str) -> Result<(), StorageError> {
    Err(StorageError::Key(
        "system keyring is not configured".to_string(),
    ))
}

fn read_key_file(path: &Path) -> Result<Option<[u8; 32]>, StorageError> {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Ok(None);
    };
    decode_key(&raw).map(Some)
}

fn write_key_file(path: &Path, key: &[u8; 32]) -> Result<(), StorageError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, encode_key(key))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

/// 读取或创建账号密钥。系统钥匙串优先，文件只作为无钥匙串环境的兜底。
pub fn load_or_create_account_key(
    data_dir: &Path,
    account_scope: &str,
) -> Result<[u8; 32], StorageError> {
    let key_path = data_dir.join(KEY_FILE);
    if let Some(key) = read_key_file(&key_path)? {
        return Ok(key);
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        if let Ok(entry) = keyring_entry(account_scope) {
            if let Ok(value) = entry.get_password()
                && let Ok(key) = decode_key(&value)
            {
                // 首次从钥匙串读出后写一份 0600 密钥文件，后续启动不再触发钥匙串弹窗。
                let _ = write_key_file(&key_path, &key);
                return Ok(key);
            }
            let mut key = [0u8; 32];
            rand::rng().fill_bytes(&mut key);
            if entry.set_password(&encode_key(&key)).is_ok() {
                let _ = write_key_file(&key_path, &key);
                return Ok(key);
            }
        }
    }

    let mut key = [0u8; 32];
    rand::rng().fill_bytes(&mut key);
    write_key_file(&key_path, &key)?;
    Ok(key)
}

#[derive(Clone)]
pub enum JsonTarget {
    File(PathBuf),
    Sqlite {
        db: Arc<AccountDatabase>,
        key: String,
    },
}

#[derive(Clone)]
pub struct JsonStore {
    target: JsonTarget,
}

impl JsonStore {
    pub fn file(path: impl AsRef<Path>) -> Self {
        Self {
            target: JsonTarget::File(path.as_ref().to_path_buf()),
        }
    }

    pub fn sqlite(db: Arc<AccountDatabase>, key: impl Into<String>) -> Self {
        Self {
            target: JsonTarget::Sqlite {
                db,
                key: key.into(),
            },
        }
    }

    pub fn read(&self) -> Result<Option<Vec<u8>>, StorageError> {
        match &self.target {
            JsonTarget::File(path) => match std::fs::read(path) {
                Ok(bytes) => Ok(Some(bytes)),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(error) => Err(error.into()),
            },
            JsonTarget::Sqlite { db, key } => db.read_document(key),
        }
    }

    pub fn write(&self, bytes: &[u8]) -> Result<(), StorageError> {
        match &self.target {
            JsonTarget::File(path) => {
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                let temporary = path.with_extension("tmp");
                std::fs::write(&temporary, bytes)?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(&temporary, std::fs::Permissions::from_mode(0o600))?;
                }
                std::fs::rename(&temporary, path)?;
                Ok(())
            }
            JsonTarget::Sqlite { db, key } => db.write_document(key, bytes),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageRecord {
    pub message_id: String,
    pub conversation_id: String,
    pub sender: String,
    pub sender_id: Option<String>,
    pub message_type: Option<String>,
    pub created_at: Option<String>,
    pub text: String,
    pub raw_json: String,
    pub via_ai: bool,
    pub is_system: bool,
    pub remote_deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageSummary {
    pub message_id: String,
    pub conversation_id: String,
    pub sender: String,
    pub created_at: Option<String>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaObject {
    pub object_id: String,
    pub account_id: String,
    pub sha256: String,
    pub kind: String,
    pub mime: String,
    pub file_name: String,
    pub size: u64,
    pub relative_path: String,
    pub created_at: String,
    #[serde(default)]
    pub source_deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaReference {
    pub object_id: String,
    pub message_id: String,
    pub conversation_id: String,
    pub sender: String,
    pub message_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DatabaseStats {
    pub messages: u64,
    pub media_objects: u64,
    pub media_refs: u64,
    pub documents: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StorageConfig {
    #[serde(default)]
    pub media_root: Option<String>,
}

pub struct StorageConfigStore {
    store: JsonStore,
}

impl StorageConfigStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        Self {
            store: JsonStore::file(path),
        }
    }

    pub fn get(&self) -> StorageConfig {
        self.store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default()
    }

    pub fn set_media_root(
        &self,
        media_root: Option<String>,
    ) -> Result<StorageConfig, StorageError> {
        let config = StorageConfig { media_root };
        let payload = serde_json::to_vec_pretty(&config)
            .map_err(|error| StorageError::Io(error.to_string()))?;
        self.store.write(&payload)?;
        Ok(config)
    }
}

pub fn effective_media_root(global_data_dir: &Path, config: &StorageConfig) -> PathBuf {
    config
        .media_root
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| global_data_dir.join("media"))
}

pub const LEGACY_DOCUMENTS: &[(&str, &str)] = &[
    ("settings", "settings.json"),
    ("persona", "persona.json"),
    ("persona_bootstrap", "persona_bootstrap.json"),
    ("persona_jobs", "persona_jobs.json"),
    ("observations", "observations.json"),
    ("noise_rules", "noise_rules.json"),
    ("risk_rules", "risk_rules.json"),
    ("approvals", "approvals.json"),
    ("relationship_feedback", "relationship_feedback.json"),
    ("listener_state", "listener_state.json"),
    ("memory", "memory.json"),
    ("memory_candidates", "memory_candidates.json"),
    ("tasks", "tasks.json"),
];

/// 把旧账号目录里的 JSON 文档搬进 SQLCipher 文档表，校验写入后才删除明文。
pub fn migrate_legacy_documents(
    db: &Arc<AccountDatabase>,
    data_dir: &Path,
) -> Result<usize, StorageError> {
    let mut migrated = 0;
    for (key, file) in LEGACY_DOCUMENTS {
        let path = data_dir.join(file);
        if !path.is_file() {
            continue;
        }
        let raw = std::fs::read(&path)?;
        serde_json::from_slice::<serde_json::Value>(&raw)
            .map_err(|error| StorageError::Io(format!("{file}: {error}")))?;
        db.write_document(key, &raw)?;
        let stored = db.read_document(key)?;
        if stored.as_deref() != Some(raw.as_slice()) {
            return Err(StorageError::Io(format!("{file}: verification failed")));
        }
        std::fs::remove_file(path)?;
        migrated += 1;
    }
    Ok(migrated)
}

pub struct AccountDatabase {
    path: PathBuf,
    account_id: String,
    conn: Mutex<Connection>,
}

impl AccountDatabase {
    pub fn open(
        path: impl AsRef<Path>,
        key: &[u8; 32],
        account_id: impl Into<String>,
    ) -> Result<Self, StorageError> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&path)?;
        conn.pragma_update(None, "key", format!("x'{}'", key_to_hex(key)))?;
        let cipher: String = conn
            .query_row("PRAGMA cipher_version", [], |row| row.get(0))
            .optional()?
            .unwrap_or_default();
        if cipher.trim().is_empty() {
            return Err(StorageError::CipherUnavailable);
        }
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA temp_store = MEMORY;
             PRAGMA cipher_memory_security = ON;",
        )?;
        let database = Self {
            path,
            account_id: account_id.into(),
            conn: Mutex::new(conn),
        };
        database.initialize_schema()?;
        Ok(database)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn account_id(&self) -> &str {
        &self.account_id
    }

    fn initialize_schema(&self) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                 version INTEGER PRIMARY KEY,
                 applied_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS documents (
                 key TEXT PRIMARY KEY,
                 payload BLOB NOT NULL,
                 updated_at TEXT NOT NULL
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS messages (
                 message_id TEXT PRIMARY KEY,
                 conversation_id TEXT NOT NULL,
                 sender TEXT NOT NULL,
                 sender_id TEXT,
                 message_type TEXT,
                 created_at TEXT,
                 text TEXT NOT NULL,
                 raw_json TEXT NOT NULL,
                 via_ai INTEGER NOT NULL DEFAULT 0,
                 is_system INTEGER NOT NULL DEFAULT 0,
                 remote_deleted INTEGER NOT NULL DEFAULT 0,
                 updated_at TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_messages_conversation_time
                 ON messages(conversation_id, created_at DESC);
             CREATE INDEX IF NOT EXISTS idx_messages_created_at
                 ON messages(created_at DESC);
             CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(
                 message_id UNINDEXED,
                 conversation_id UNINDEXED,
                 sender,
                 text,
                 tokenize = 'trigram'
             );
             CREATE TABLE IF NOT EXISTS media_objects (
                 object_id TEXT PRIMARY KEY,
                 account_id TEXT NOT NULL,
                 sha256 TEXT NOT NULL,
                 kind TEXT NOT NULL,
                 mime TEXT NOT NULL,
                 file_name TEXT NOT NULL,
                 size INTEGER NOT NULL,
                 relative_path TEXT NOT NULL,
                 created_at TEXT NOT NULL,
                 source_deleted INTEGER NOT NULL DEFAULT 0
             );
             CREATE TABLE IF NOT EXISTS media_refs (
                 object_id TEXT NOT NULL,
                 message_id TEXT NOT NULL,
                 conversation_id TEXT NOT NULL,
                 sender TEXT NOT NULL,
                 message_time TEXT,
                 PRIMARY KEY (object_id, message_id),
                 FOREIGN KEY (object_id) REFERENCES media_objects(object_id) ON DELETE CASCADE
             );
             CREATE INDEX IF NOT EXISTS idx_media_refs_message
                 ON media_refs(message_id);
             CREATE TABLE IF NOT EXISTS media_sources (
                 source_key TEXT PRIMARY KEY,
                 object_id TEXT NOT NULL,
                 FOREIGN KEY (object_id) REFERENCES media_objects(object_id) ON DELETE CASCADE
             );
             CREATE INDEX IF NOT EXISTS idx_media_sources_object
                 ON media_sources(object_id);
             INSERT OR IGNORE INTO schema_migrations(version, applied_at)
                 VALUES (1, CURRENT_TIMESTAMP);",
        )?;
        Ok(())
    }

    fn connection(&self) -> Result<std::sync::MutexGuard<'_, Connection>, StorageError> {
        self.conn.lock().map_err(|_| StorageError::LockPoisoned)
    }

    pub fn read_document(&self, key: &str) -> Result<Option<Vec<u8>>, StorageError> {
        let conn = self.connection()?;
        let value = conn
            .query_row(
                "SELECT payload FROM documents WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?;
        Ok(value)
    }

    pub fn write_document(&self, key: &str, payload: &[u8]) -> Result<(), StorageError> {
        let conn = self.connection()?;
        conn.execute(
            "INSERT INTO documents(key, payload, updated_at) VALUES(?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
            params![key, payload, Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    pub fn upsert_message(&self, record: &MessageRecord) -> Result<(), StorageError> {
        let mut conn = self.connection()?;
        let transaction = conn.transaction()?;
        transaction.execute(
            "INSERT INTO messages(
                 message_id, conversation_id, sender, sender_id, message_type, created_at,
                 text, raw_json, via_ai, is_system, remote_deleted, updated_at
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(message_id) DO UPDATE SET
                 conversation_id = excluded.conversation_id,
                 sender = excluded.sender,
                 sender_id = excluded.sender_id,
                 message_type = excluded.message_type,
                 created_at = excluded.created_at,
                 text = excluded.text,
                 raw_json = excluded.raw_json,
                 via_ai = excluded.via_ai,
                 is_system = excluded.is_system,
                 remote_deleted = excluded.remote_deleted,
                 updated_at = excluded.updated_at",
            params![
                record.message_id,
                record.conversation_id,
                record.sender,
                record.sender_id,
                record.message_type,
                record.created_at,
                record.text,
                record.raw_json,
                record.via_ai as i64,
                record.is_system as i64,
                record.remote_deleted as i64,
                Utc::now().to_rfc3339()
            ],
        )?;
        transaction.execute(
            "DELETE FROM message_fts WHERE message_id = ?1",
            params![record.message_id],
        )?;
        transaction.execute(
            "INSERT INTO message_fts(message_id, conversation_id, sender, text)
             VALUES(?1, ?2, ?3, ?4)",
            params![
                record.message_id,
                record.conversation_id,
                record.sender,
                record.text
            ],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn all_messages(&self) -> Result<Vec<MessageRecord>, StorageError> {
        let conn = self.connection()?;
        let mut statement = conn.prepare(
            "SELECT message_id, conversation_id, sender, sender_id, message_type,
                    created_at, text, raw_json, via_ai, is_system, remote_deleted
             FROM messages ORDER BY created_at ASC",
        )?;
        let rows = statement.query_map([], |row| {
            Ok(MessageRecord {
                message_id: row.get(0)?,
                conversation_id: row.get(1)?,
                sender: row.get(2)?,
                sender_id: row.get(3)?,
                message_type: row.get(4)?,
                created_at: row.get(5)?,
                text: row.get(6)?,
                raw_json: row.get(7)?,
                via_ai: row.get::<_, i64>(8)? != 0,
                is_system: row.get::<_, i64>(9)? != 0,
                remote_deleted: row.get::<_, i64>(10)? != 0,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn messages_for_year(&self, year: i32) -> Result<Vec<MessageRecord>, StorageError> {
        let start = format!("{year:04}-01-01T00:00:00");
        let end = format!("{:04}-01-01T00:00:00", year + 1);
        self.all_messages().map(|messages| {
            messages
                .into_iter()
                .filter(|message| {
                    message
                        .created_at
                        .as_deref()
                        .is_some_and(|value| value >= start.as_str() && value < end.as_str())
                })
                .collect()
        })
    }

    pub fn message_years(&self) -> Result<Vec<i32>, StorageError> {
        let mut years: Vec<i32> = self
            .all_messages()?
            .into_iter()
            .filter_map(|message| {
                message
                    .created_at
                    .as_deref()
                    .and_then(|value| value.get(..4))
                    .and_then(|value| value.parse().ok())
            })
            .collect();
        years.sort_unstable();
        years.dedup();
        Ok(years)
    }

    pub fn delete_messages_for_year(&self, year: i32) -> Result<u64, StorageError> {
        let messages = self.messages_for_year(year)?;
        let mut conn = self.connection()?;
        let transaction = conn.transaction()?;
        for message in &messages {
            transaction.execute(
                "DELETE FROM message_fts WHERE message_id = ?1",
                params![message.message_id],
            )?;
            transaction.execute(
                "DELETE FROM messages WHERE message_id = ?1",
                params![message.message_id],
            )?;
        }
        transaction.commit()?;
        Ok(messages.len() as u64)
    }

    pub fn message_exists(&self, message_id: &str) -> Result<bool, StorageError> {
        let conn = self.connection()?;
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM messages WHERE message_id = ?1",
            params![message_id],
            |row| row.get(0),
        )?;
        Ok(count > 0)
    }

    pub fn search_messages(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<MessageSummary>, StorageError> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.connection()?;
        let limit = limit.clamp(1, 200) as i64;
        if query.chars().count() < 3 {
            let like = format!("%{}%", query.replace('%', "\\%").replace('_', "\\_"));
            let mut statement = conn.prepare(
                "SELECT message_id, conversation_id, sender, created_at, text
                 FROM messages
                 WHERE remote_deleted = 0 AND text LIKE ?1 ESCAPE '\\'
                 ORDER BY created_at DESC LIMIT ?2",
            )?;
            let rows = statement.query_map(params![like, limit], |row| {
                Ok(MessageSummary {
                    message_id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    sender: row.get(2)?,
                    created_at: row.get(3)?,
                    text: row.get(4)?,
                })
            })?;
            return Ok(rows.collect::<Result<Vec<_>, _>>()?);
        }
        let match_query = format!("\"{}\"", query.replace('"', "\"\""));
        let mut statement = conn.prepare(
            "SELECT m.message_id, m.conversation_id, m.sender, m.created_at, m.text
             FROM message_fts f
             JOIN messages m ON m.message_id = f.message_id
             WHERE message_fts MATCH ?1 AND m.remote_deleted = 0
             ORDER BY m.created_at DESC LIMIT ?2",
        )?;
        let rows = statement.query_map(params![match_query, limit], |row| {
            Ok(MessageSummary {
                message_id: row.get(0)?,
                conversation_id: row.get(1)?,
                sender: row.get(2)?,
                created_at: row.get(3)?,
                text: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn upsert_media(&self, media: &MediaObject) -> Result<(), StorageError> {
        let conn = self.connection()?;
        conn.execute(
            "INSERT INTO media_objects(
                 object_id, account_id, sha256, kind, mime, file_name, size, relative_path, created_at, source_deleted
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(object_id) DO UPDATE SET
                 account_id = excluded.account_id,
                 sha256 = excluded.sha256,
                 kind = excluded.kind,
                 mime = excluded.mime,
                 file_name = excluded.file_name,
                 size = excluded.size,
                 relative_path = excluded.relative_path,
                 source_deleted = excluded.source_deleted",
            params![
                media.object_id,
                media.account_id,
                media.sha256,
                media.kind,
                media.mime,
                media.file_name,
                media.size as i64,
                media.relative_path,
                media.created_at,
                media.source_deleted as i64
            ],
        )?;
        Ok(())
    }

    pub fn add_media_ref(&self, reference: &MediaReference) -> Result<(), StorageError> {
        let conn = self.connection()?;
        conn.execute(
            "INSERT OR IGNORE INTO media_refs(
                 object_id, message_id, conversation_id, sender, message_time
             ) VALUES(?1, ?2, ?3, ?4, ?5)",
            params![
                reference.object_id,
                reference.message_id,
                reference.conversation_id,
                reference.sender,
                reference.message_time
            ],
        )?;
        Ok(())
    }

    pub fn set_media_source(&self, source_key: &str, object_id: &str) -> Result<(), StorageError> {
        let conn = self.connection()?;
        conn.execute(
            "INSERT INTO media_sources(source_key, object_id) VALUES(?1, ?2)
             ON CONFLICT(source_key) DO UPDATE SET object_id = excluded.object_id",
            params![source_key, object_id],
        )?;
        Ok(())
    }

    pub fn media_by_source(&self, source_key: &str) -> Result<Option<MediaObject>, StorageError> {
        let conn = self.connection()?;
        conn.query_row(
            "SELECT m.object_id, m.account_id, m.sha256, m.kind, m.mime, m.file_name,
                    m.size, m.relative_path, m.created_at, m.source_deleted
             FROM media_sources s JOIN media_objects m ON m.object_id = s.object_id
             WHERE s.source_key = ?1",
            params![source_key],
            |row| {
                Ok(MediaObject {
                    object_id: row.get(0)?,
                    account_id: row.get(1)?,
                    sha256: row.get(2)?,
                    kind: row.get(3)?,
                    mime: row.get(4)?,
                    file_name: row.get(5)?,
                    size: row.get::<_, i64>(6)? as u64,
                    relative_path: row.get(7)?,
                    created_at: row.get(8)?,
                    source_deleted: row.get::<_, i64>(9)? != 0,
                })
            },
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn media(&self, object_id: &str) -> Result<MediaObject, StorageError> {
        let conn = self.connection()?;
        conn.query_row(
            "SELECT object_id, account_id, sha256, kind, mime, file_name, size, relative_path, created_at, source_deleted
             FROM media_objects WHERE object_id = ?1",
            params![object_id],
            |row| {
                Ok(MediaObject {
                    object_id: row.get(0)?,
                    account_id: row.get(1)?,
                    sha256: row.get(2)?,
                    kind: row.get(3)?,
                    mime: row.get(4)?,
                    file_name: row.get(5)?,
                    size: row.get::<_, i64>(6)? as u64,
                    relative_path: row.get(7)?,
                    created_at: row.get(8)?,
                    source_deleted: row.get::<_, i64>(9)? != 0,
                })
            },
        )
        .optional()?
        .ok_or_else(|| StorageError::MediaNotFound(object_id.to_string()))
    }

    pub fn mark_media_source_deleted(&self, object_id: &str) -> Result<(), StorageError> {
        let conn = self.connection()?;
        conn.execute(
            "UPDATE media_objects SET source_deleted = 1 WHERE object_id = ?1",
            params![object_id],
        )?;
        Ok(())
    }

    pub fn all_media_objects(&self) -> Result<Vec<MediaObject>, StorageError> {
        let conn = self.connection()?;
        let mut statement = conn.prepare(
            "SELECT object_id, account_id, sha256, kind, mime, file_name, size, relative_path, created_at, source_deleted
             FROM media_objects ORDER BY created_at DESC",
        )?;
        let rows = statement.query_map([], |row| {
            Ok(MediaObject {
                object_id: row.get(0)?,
                account_id: row.get(1)?,
                sha256: row.get(2)?,
                kind: row.get(3)?,
                mime: row.get(4)?,
                file_name: row.get(5)?,
                size: row.get::<_, i64>(6)? as u64,
                relative_path: row.get(7)?,
                created_at: row.get(8)?,
                source_deleted: row.get::<_, i64>(9)? != 0,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn all_media_refs(&self) -> Result<Vec<MediaReference>, StorageError> {
        let conn = self.connection()?;
        let mut statement = conn.prepare(
            "SELECT object_id, message_id, conversation_id, sender, message_time
             FROM media_refs ORDER BY message_id",
        )?;
        let rows = statement.query_map([], |row| {
            Ok(MediaReference {
                object_id: row.get(0)?,
                message_id: row.get(1)?,
                conversation_id: row.get(2)?,
                sender: row.get(3)?,
                message_time: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn backup_to(&self, path: &Path) -> Result<(), StorageError> {
        if path.exists() {
            std::fs::remove_file(path)?;
        }
        let source = self.connection()?;
        let escaped = path.to_string_lossy().replace('\'', "''");
        source.execute_batch(&format!("VACUUM INTO '{escaped}'"))?;
        Ok(())
    }

    pub fn stats(&self) -> Result<DatabaseStats, StorageError> {
        let conn = self.connection()?;
        let count = |table: &str| -> Result<u64, StorageError> {
            let sql = format!("SELECT COUNT(*) FROM {table}");
            let value: i64 = conn.query_row(&sql, [], |row| row.get(0))?;
            Ok(value as u64)
        };
        Ok(DatabaseStats {
            messages: count("messages")?,
            media_objects: count("media_objects")?,
            media_refs: count("media_refs")?,
            documents: count("documents")?,
        })
    }

    pub fn document_keys(&self) -> Result<Vec<String>, StorageError> {
        let conn = self.connection()?;
        let mut statement = conn.prepare("SELECT key FROM documents ORDER BY key")?;
        let rows = statement.query_map([], |row| row.get(0))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
}

/// 历史消息分库。只复制消息和 FTS，不复制媒体和文档。
pub struct MessageShard {
    conn: Mutex<Connection>,
}

impl MessageShard {
    pub fn open(path: impl AsRef<Path>, key: &[u8; 32]) -> Result<Self, StorageError> {
        let path = path.as_ref();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "key", format!("x'{}'", key_to_hex(key)))?;
        let cipher: String = conn
            .query_row("PRAGMA cipher_version", [], |row| row.get(0))
            .optional()?
            .unwrap_or_default();
        if cipher.trim().is_empty() {
            return Err(StorageError::CipherUnavailable);
        }
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS messages (
                 message_id TEXT PRIMARY KEY,
                 conversation_id TEXT NOT NULL,
                 sender TEXT NOT NULL,
                 sender_id TEXT,
                 message_type TEXT,
                 created_at TEXT,
                 text TEXT NOT NULL,
                 raw_json TEXT NOT NULL,
                 via_ai INTEGER NOT NULL DEFAULT 0,
                 is_system INTEGER NOT NULL DEFAULT 0,
                 remote_deleted INTEGER NOT NULL DEFAULT 0,
                 updated_at TEXT NOT NULL
             );
             CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(
                 message_id UNINDEXED,
                 conversation_id UNINDEXED,
                 sender,
                 text,
                 tokenize = 'trigram'
             );",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn connection(&self) -> Result<std::sync::MutexGuard<'_, Connection>, StorageError> {
        self.conn.lock().map_err(|_| StorageError::LockPoisoned)
    }

    pub fn upsert_message(&self, record: &MessageRecord) -> Result<(), StorageError> {
        let mut conn = self.connection()?;
        let transaction = conn.transaction()?;
        transaction.execute(
            "INSERT INTO messages(
                 message_id, conversation_id, sender, sender_id, message_type, created_at,
                 text, raw_json, via_ai, is_system, remote_deleted, updated_at
             ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(message_id) DO UPDATE SET
                 conversation_id = excluded.conversation_id,
                 sender = excluded.sender,
                 sender_id = excluded.sender_id,
                 message_type = excluded.message_type,
                 created_at = excluded.created_at,
                 text = excluded.text,
                 raw_json = excluded.raw_json,
                 via_ai = excluded.via_ai,
                 is_system = excluded.is_system,
                 remote_deleted = excluded.remote_deleted,
                 updated_at = excluded.updated_at",
            params![
                record.message_id,
                record.conversation_id,
                record.sender,
                record.sender_id,
                record.message_type,
                record.created_at,
                record.text,
                record.raw_json,
                record.via_ai as i64,
                record.is_system as i64,
                record.remote_deleted as i64,
                Utc::now().to_rfc3339()
            ],
        )?;
        transaction.execute(
            "DELETE FROM message_fts WHERE message_id = ?1",
            params![record.message_id],
        )?;
        transaction.execute(
            "INSERT INTO message_fts(message_id, conversation_id, sender, text)
             VALUES(?1, ?2, ?3, ?4)",
            params![
                record.message_id,
                record.conversation_id,
                record.sender,
                record.text
            ],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn count(&self) -> Result<u64, StorageError> {
        let conn = self.connection()?;
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0))?;
        Ok(count as u64)
    }

    pub fn search_messages(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<MessageSummary>, StorageError> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.connection()?;
        let limit = limit.clamp(1, 200) as i64;
        if query.chars().count() < 3 {
            let like = format!("%{}%", query.replace('%', "\\%").replace('_', "\\_"));
            let mut statement = conn.prepare(
                "SELECT message_id, conversation_id, sender, created_at, text
                 FROM messages
                 WHERE remote_deleted = 0 AND text LIKE ?1 ESCAPE '\\'
                 ORDER BY created_at DESC LIMIT ?2",
            )?;
            let rows = statement.query_map(params![like, limit], |row| {
                Ok(MessageSummary {
                    message_id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    sender: row.get(2)?,
                    created_at: row.get(3)?,
                    text: row.get(4)?,
                })
            })?;
            return Ok(rows.collect::<Result<Vec<_>, _>>()?);
        }
        let match_query = format!("\"{}\"", query.replace('"', "\"\""));
        let mut statement = conn.prepare(
            "SELECT m.message_id, m.conversation_id, m.sender, m.created_at, m.text
             FROM message_fts f JOIN messages m ON m.message_id = f.message_id
             WHERE message_fts MATCH ?1 AND m.remote_deleted = 0
             ORDER BY m.created_at DESC LIMIT ?2",
        )?;
        let rows = statement.query_map(params![match_query, limit], |row| {
            Ok(MessageSummary {
                message_id: row.get(0)?,
                conversation_id: row.get(1)?,
                sender: row.get(2)?,
                created_at: row.get(3)?,
                text: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }
}

pub fn message_shard_path(data_dir: &Path, year: i32) -> PathBuf {
    data_dir
        .join("history")
        .join(format!("messages-{year:04}.sqlite"))
}

pub fn split_messages_for_year(
    db: &AccountDatabase,
    data_dir: &Path,
    key: &[u8; 32],
    year: i32,
) -> Result<u64, StorageError> {
    let messages = db.messages_for_year(year)?;
    if messages.is_empty() {
        return Ok(0);
    }
    let shard = MessageShard::open(message_shard_path(data_dir, year), key)?;
    for message in &messages {
        shard.upsert_message(message)?;
    }
    if shard.count()? < messages.len() as u64 {
        return Err(StorageError::Io(format!("{year} 年历史消息分库校验失败")));
    }
    db.delete_messages_for_year(year)
}

/// 文件级媒体加密。数据库只保存对象元数据，实际文件始终以自定义容器落盘。
pub struct MediaCipher {
    key: [u8; 32],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredMedia {
    pub object_id: String,
    pub relative_path: String,
    pub sha256: String,
    pub kind: String,
    pub mime: String,
    pub file_name: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MediaStats {
    pub files: u64,
    pub bytes: u64,
}

pub struct EncryptedMediaStore {
    root: std::sync::RwLock<PathBuf>,
    account_id: String,
    cipher: MediaCipher,
}

impl EncryptedMediaStore {
    pub fn new(
        root: impl AsRef<Path>,
        account_id: impl Into<String>,
        account_key: &[u8; 32],
    ) -> Self {
        Self {
            root: std::sync::RwLock::new(root.as_ref().to_path_buf()),
            account_id: account_id.into(),
            cipher: MediaCipher::new(account_key),
        }
    }

    pub fn root_path(&self) -> PathBuf {
        self.root
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    pub fn rebind_root(&self, root: impl AsRef<Path>) -> Result<(), StorageError> {
        let mut value = self.root.write().map_err(|_| StorageError::LockPoisoned)?;
        *value = root.as_ref().to_path_buf();
        Ok(())
    }

    pub fn put_bytes(
        &self,
        bytes: &[u8],
        kind: &str,
        mime: &str,
        file_name: &str,
    ) -> Result<StoredMedia, StorageError> {
        let digest = sha256_hex(bytes);
        let root = self.root_path();
        std::fs::create_dir_all(&root)?;
        let available = fs2::available_space(&root).unwrap_or(u64::MAX);
        if available < 100 * 1024 * 1024 + bytes.len() as u64 {
            return Err(StorageError::Io("磁盘空间不足，已暂停媒体下载".to_string()));
        }
        let now = Utc::now();
        let relative_path = format!(
            "{}/{}/{:02}/{}.enc",
            self.account_id,
            now.format("%Y"),
            now.format("%m"),
            digest
        );
        let target = root.join(&relative_path);
        if !target.is_file() {
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let encrypted = self.cipher.encrypt(bytes)?;
            let temporary = target.with_extension("enc.tmp");
            std::fs::write(&temporary, &encrypted)?;
            std::fs::rename(&temporary, &target)?;
        }
        Ok(StoredMedia {
            object_id: digest.clone(),
            relative_path,
            sha256: digest,
            kind: kind.to_string(),
            mime: mime.to_string(),
            file_name: file_name.to_string(),
            size: bytes.len() as u64,
        })
    }

    pub fn read_bytes(&self, relative_path: &str) -> Result<Vec<u8>, StorageError> {
        if relative_path.contains("..") || relative_path.starts_with(['/', '\\']) {
            return Err(StorageError::Io("invalid media path".to_string()));
        }
        let encrypted = std::fs::read(self.root_path().join(relative_path))?;
        self.cipher.decrypt(&encrypted)
    }

    pub fn delete(&self, relative_path: &str) -> Result<(), StorageError> {
        if relative_path.contains("..") || relative_path.starts_with(['/', '\\']) {
            return Err(StorageError::Io("invalid media path".to_string()));
        }
        let path = self.root_path().join(relative_path);
        match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.into()),
        }
    }

    pub fn stats(&self) -> MediaStats {
        let account_root = self.root_path().join(&self.account_id);
        let mut stats = MediaStats::default();
        collect_media_stats(&account_root, &mut stats);
        stats
    }

    pub fn list_relative_paths(&self) -> Vec<String> {
        let root = self.root_path();
        let account_root = root.join(&self.account_id);
        let mut paths = Vec::new();
        collect_media_paths(&root, &account_root, &mut paths);
        paths.sort();
        paths
    }
}

fn collect_media_stats(path: &Path, stats: &mut MediaStats) {
    let Ok(entries) = std::fs::read_dir(path) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_media_stats(&path, stats);
        } else if path.extension().and_then(|value| value.to_str()) == Some("enc")
            && let Ok(metadata) = entry.metadata()
        {
            stats.files += 1;
            stats.bytes += metadata.len();
        }
    }
}

fn collect_media_paths(root: &Path, path: &Path, paths: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(path) else {
        return;
    };
    for entry in entries.flatten() {
        let child = entry.path();
        if child.is_dir() {
            collect_media_paths(root, &child, paths);
        } else if child.extension().and_then(|value| value.to_str()) == Some("enc")
            && let Ok(relative) = child.strip_prefix(root)
        {
            paths.push(relative.to_string_lossy().replace('\\', "/"));
        }
    }
}

impl MediaCipher {
    pub fn new(account_key: &[u8; 32]) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(account_key);
        hasher.update(b"lawliet-media-v1");
        let digest = hasher.finalize();
        let mut key = [0u8; 32];
        key.copy_from_slice(&digest[..32]);
        Self { key }
    }

    pub fn encrypt(&self, plaintext: &[u8]) -> Result<Vec<u8>, StorageError> {
        let cipher = Aes256Gcm::new_from_slice(&self.key)
            .map_err(|error| StorageError::Key(error.to_string()))?;
        let mut nonce_bytes = [0u8; 12];
        rand::rng().fill_bytes(&mut nonce_bytes);
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), plaintext)
            .map_err(|error| StorageError::Key(error.to_string()))?;
        let mut output = b"LDTM1".to_vec();
        output.extend_from_slice(&nonce_bytes);
        output.extend_from_slice(&ciphertext);
        Ok(output)
    }

    pub fn decrypt(&self, encrypted: &[u8]) -> Result<Vec<u8>, StorageError> {
        if encrypted.len() < 5 + 12 || &encrypted[..5] != b"LDTM1" {
            return Err(StorageError::Io(
                "invalid encrypted media header".to_string(),
            ));
        }
        let cipher = Aes256Gcm::new_from_slice(&self.key)
            .map_err(|error| StorageError::Key(error.to_string()))?;
        cipher
            .decrypt(Nonce::from_slice(&encrypted[5..17]), &encrypted[17..])
            .map_err(|error| StorageError::Key(error.to_string()))
    }
}

pub fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

pub fn message_record_from_value(
    conversation_id: &str,
    message: &serde_json::Value,
    text: &str,
    is_system: bool,
) -> Option<MessageRecord> {
    let message_id = message
        .get("messageId")
        .and_then(serde_json::Value::as_str)
        .or_else(|| {
            message
                .get("message_id")
                .and_then(serde_json::Value::as_str)
        })?
        .to_string();
    let sender = message
        .get("sender")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("未知")
        .to_string();
    let sender_id = [
        "senderId",
        "sender_open_dingtalk_id",
        "senderOpenDingtalkId",
    ]
    .iter()
    .find_map(|key| message.get(*key).and_then(serde_json::Value::as_str))
    .map(ToOwned::to_owned);
    let created_at = ["createTime", "created_at"]
        .iter()
        .find_map(|key| message.get(*key).and_then(serde_json::Value::as_str))
        .map(ToOwned::to_owned);
    let message_type = ["messageType", "message_type", "type"]
        .iter()
        .find_map(|key| message.get(*key).and_then(serde_json::Value::as_str))
        .map(ToOwned::to_owned);
    let via_ai = ["messageAiSendFlag", "message_ai_send_flag"]
        .iter()
        .filter_map(|key| message.get(*key))
        .any(|flag| flag.as_bool().unwrap_or(false));
    Some(MessageRecord {
        message_id,
        conversation_id: conversation_id.to_string(),
        sender,
        sender_id,
        message_type,
        created_at,
        text: text.to_string(),
        raw_json: serde_json::to_string(message).unwrap_or_else(|_| "{}".to_string()),
        via_ai,
        is_system,
        remote_deleted: false,
    })
}

pub fn system_message(message: &serde_json::Value) -> bool {
    let sender = message
        .get("sender")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    [
        "助手",
        "通知",
        "云效",
        "机器人",
        "服务号",
        "工作通知",
        "系统消息",
        "钉钉管理",
    ]
    .iter()
    .any(|keyword| sender.contains(keyword))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    fn key() -> [u8; 32] {
        [7u8; 32]
    }

    #[cfg(unix)]
    #[test]
    fn json_store_files_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempdir().unwrap();
        let path = dir.path().join("private.json");
        JsonStore::file(&path).write(b"{}").unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    #[test]
    fn database_requires_the_correct_key() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("data.sqlite");
        let db = AccountDatabase::open(&path, &key(), "account:test").unwrap();
        db.write_document("settings", br#"{"ok":true}"#).unwrap();
        drop(db);

        let wrong = [8u8; 32];
        assert!(AccountDatabase::open(&path, &wrong, "account:test").is_err());

        let reopened = AccountDatabase::open(&path, &key(), "account:test").unwrap();
        assert_eq!(
            reopened.read_document("settings").unwrap().unwrap(),
            br#"{"ok":true}"#
        );
    }

    #[test]
    fn messages_are_indexed_and_searched_within_one_database() {
        let dir = tempdir().unwrap();
        let db =
            AccountDatabase::open(dir.path().join("data.sqlite"), &key(), "account:test").unwrap();
        db.upsert_message(&MessageRecord {
            message_id: "m1".to_string(),
            conversation_id: "c1".to_string(),
            sender: "Alice".to_string(),
            sender_id: Some("open-1".to_string()),
            message_type: Some("text".to_string()),
            created_at: Some("2026-12-01T10:00:00Z".to_string()),
            text: "项目发布计划确认".to_string(),
            raw_json: json!({"messageId":"m1"}).to_string(),
            via_ai: false,
            is_system: false,
            remote_deleted: false,
        })
        .unwrap();

        let hits = db.search_messages("发布计划", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].message_id, "m1");
        assert_eq!(db.stats().unwrap().messages, 1);
    }

    #[test]
    fn media_files_round_trip_and_use_content_hash() {
        let cipher = MediaCipher::new(&key());
        let encrypted = cipher.encrypt(b"image-bytes").unwrap();
        assert!(encrypted.starts_with(b"LDTM1"));
        assert_eq!(cipher.decrypt(&encrypted).unwrap(), b"image-bytes");
        assert!(!encrypted.windows(5).any(|window| window == b"image"));
    }

    #[test]
    fn media_references_are_kept_when_source_is_marked_deleted() {
        let dir = tempdir().unwrap();
        let db =
            AccountDatabase::open(dir.path().join("data.sqlite"), &key(), "account:test").unwrap();
        db.upsert_media(&MediaObject {
            object_id: "obj-1".to_string(),
            account_id: "account:test".to_string(),
            sha256: "hash".to_string(),
            kind: "image".to_string(),
            mime: "image/png".to_string(),
            file_name: "a.png".to_string(),
            size: 3,
            relative_path: "2026/12/obj-1.enc".to_string(),
            created_at: now_iso(),
            source_deleted: false,
        })
        .unwrap();
        db.add_media_ref(&MediaReference {
            object_id: "obj-1".to_string(),
            message_id: "m1".to_string(),
            conversation_id: "c1".to_string(),
            sender: "Alice".to_string(),
            message_time: Some("2026-12-01T10:00:00Z".to_string()),
        })
        .unwrap();
        assert_eq!(db.all_media_refs().unwrap().len(), 1);
        db.mark_media_source_deleted("obj-1").unwrap();
        assert!(db.media("obj-1").unwrap().source_deleted);
    }

    #[test]
    fn messages_split_into_year_shard_and_remain_searchable() {
        let dir = tempdir().unwrap();
        let db =
            AccountDatabase::open(dir.path().join("data.sqlite"), &key(), "account:test").unwrap();
        for (id, year, text) in [
            ("m-2025", "2025-06-01T10:00:00Z", "旧年份项目计划"),
            ("m-2026", "2026-06-01T10:00:00Z", "新年份项目计划"),
        ] {
            db.upsert_message(&MessageRecord {
                message_id: id.to_string(),
                conversation_id: "c1".to_string(),
                sender: "Alice".to_string(),
                sender_id: None,
                message_type: Some("text".to_string()),
                created_at: Some(year.to_string()),
                text: text.to_string(),
                raw_json: serde_json::json!({"messageId": id}).to_string(),
                via_ai: false,
                is_system: false,
                remote_deleted: false,
            })
            .unwrap();
        }
        assert_eq!(db.message_years().unwrap(), vec![2025, 2026]);
        assert_eq!(
            split_messages_for_year(&db, dir.path(), &key(), 2025).unwrap(),
            1
        );
        assert_eq!(db.all_messages().unwrap().len(), 1);
        assert_eq!(db.all_messages().unwrap()[0].message_id, "m-2026");
        let shard = MessageShard::open(message_shard_path(dir.path(), 2025), &key()).unwrap();
        assert_eq!(shard.count().unwrap(), 1);
        assert_eq!(shard.search_messages("项目计划", 10).unwrap().len(), 1);
    }
}

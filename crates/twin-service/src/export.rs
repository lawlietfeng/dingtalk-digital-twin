use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use argon2::Argon2;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::storage::{AccountDatabase, EncryptedMediaStore, MediaObject, now_iso, sha256_hex};

const FORMAT: &str = "lawliet-account-export";
const FORMAT_VERSION: u32 = 1;
const VOLUME_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Serialize, Deserialize)]
struct ManifestEnvelope {
    version: u32,
    salt: String,
    nonce: String,
    ciphertext: String,
    plaintext_hash: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct ExportManifest {
    format: String,
    version: u32,
    account_id: String,
    account_scope: String,
    created_at: String,
    account_key: String,
    files: Vec<ExportChunk>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExportChunk {
    path: String,
    volume: u32,
    offset: u64,
    length: u64,
    chunk_index: u32,
    chunk_count: u32,
    sha256: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ExportInfo {
    pub package_dir: String,
    pub volumes: u32,
    pub files: u64,
    pub bytes: u64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ImportInfo {
    pub imported_messages: u64,
    pub imported_media: u64,
    pub imported_documents: u64,
}

fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|error| error.to_string())?;
    Ok(key)
}

fn encrypt_manifest(
    manifest: &ExportManifest,
    passphrase: &str,
) -> Result<ManifestEnvelope, String> {
    let plaintext = serde_json::to_vec(manifest).map_err(|error| error.to_string())?;
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    rand::rng().fill_bytes(&mut salt);
    rand::rng().fill_bytes(&mut nonce_bytes);
    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|error| error.to_string())?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext.as_ref())
        .map_err(|error| error.to_string())?;
    Ok(ManifestEnvelope {
        version: 1,
        salt: STANDARD.encode(salt),
        nonce: STANDARD.encode(nonce_bytes),
        ciphertext: STANDARD.encode(ciphertext),
        plaintext_hash: sha256_hex(&plaintext),
    })
}

fn decrypt_manifest(
    envelope: &ManifestEnvelope,
    passphrase: &str,
) -> Result<ExportManifest, String> {
    let salt = STANDARD
        .decode(&envelope.salt)
        .map_err(|error| error.to_string())?;
    let nonce = STANDARD
        .decode(&envelope.nonce)
        .map_err(|error| error.to_string())?;
    let ciphertext = STANDARD
        .decode(&envelope.ciphertext)
        .map_err(|error| error.to_string())?;
    if nonce.len() != 12 {
        return Err("导出清单 nonce 无效".to_string());
    }
    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|error| error.to_string())?;
    let plaintext = cipher
        .decrypt(Nonce::from_slice(&nonce), ciphertext.as_ref())
        .map_err(|_| "恢复密码错误或导出包已损坏".to_string())?;
    if sha256_hex(&plaintext) != envelope.plaintext_hash {
        return Err("导出清单校验失败".to_string());
    }
    serde_json::from_slice(&plaintext).map_err(|error| error.to_string())
}

fn append_to_volume(root: &Path, volume: u32, data: &[u8]) -> Result<u64, String> {
    let path = root.join(format!("volume-{volume:04}.ldt"));
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .read(true)
        .open(&path)
        .map_err(|error| error.to_string())?;
    let offset = file
        .seek(SeekFrom::End(0))
        .map_err(|error| error.to_string())?;
    file.write_all(data).map_err(|error| error.to_string())?;
    Ok(offset)
}

fn package_directory(parent: &Path) -> Result<PathBuf, String> {
    let stamp = Utc::now().format("%Y%m%d%H%M%S");
    let mut path = parent.join(format!("lawliet-export-{stamp}"));
    let mut suffix = 1u32;
    while path.exists() {
        path = parent.join(format!("lawliet-export-{stamp}-{suffix}"));
        suffix += 1;
    }
    std::fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

pub fn create_account_export(
    db: Arc<AccountDatabase>,
    media_store: &EncryptedMediaStore,
    account_id: &str,
    account_key: &[u8; 32],
    destination: &Path,
    passphrase: &str,
) -> Result<ExportInfo, String> {
    if passphrase.trim().len() < 8 {
        return Err("恢复密码至少 8 位".to_string());
    }
    std::fs::create_dir_all(destination).map_err(|error| error.to_string())?;
    let package = package_directory(destination)?;
    let staging_db = package.join(".database.sqlite");
    db.backup_to(&staging_db)
        .map_err(|error| error.to_string())?;

    let mut files = vec![("database.sqlite".to_string(), staging_db.clone())];
    for relative in media_store.list_relative_paths() {
        let path = media_store.root_path().join(&relative);
        if path.is_file() {
            files.push((format!("media/{relative}"), path));
        }
    }

    let mut chunks = Vec::new();
    let mut volume = 1u32;
    let mut volume_size = 0usize;
    let mut total_bytes = 0u64;
    for (archive_path, source) in &files {
        let bytes = std::fs::read(source).map_err(|error| error.to_string())?;
        total_bytes += bytes.len() as u64;
        let count = bytes.len().div_ceil(VOLUME_BYTES).max(1) as u32;
        for (index, chunk) in bytes.chunks(VOLUME_BYTES).enumerate() {
            if volume_size > 0 && volume_size + chunk.len() > VOLUME_BYTES {
                volume += 1;
                volume_size = 0;
            }
            let offset = append_to_volume(&package, volume, chunk)?;
            chunks.push(ExportChunk {
                path: archive_path.clone(),
                volume,
                offset,
                length: chunk.len() as u64,
                chunk_index: index as u32,
                chunk_count: count,
                sha256: sha256_hex(chunk),
            });
            volume_size += chunk.len();
        }
    }

    let volume_count = chunks.iter().map(|chunk| chunk.volume).max().unwrap_or(1);
    let manifest = ExportManifest {
        format: FORMAT.to_string(),
        version: FORMAT_VERSION,
        account_id: account_id.to_string(),
        account_scope: account_id.to_string(),
        created_at: now_iso(),
        account_key: STANDARD.encode(account_key),
        files: chunks,
    };
    let envelope = encrypt_manifest(&manifest, passphrase)?;
    let manifest_payload =
        serde_json::to_vec_pretty(&envelope).map_err(|error| error.to_string())?;
    std::fs::write(package.join("manifest.json"), manifest_payload)
        .map_err(|error| error.to_string())?;
    let _ = std::fs::remove_file(staging_db);
    Ok(ExportInfo {
        package_dir: package.to_string_lossy().into_owned(),
        volumes: volume_count,
        files: files.len() as u64,
        bytes: total_bytes,
    })
}

fn read_manifest(package: &Path) -> Result<ManifestEnvelope, String> {
    let bytes = std::fs::read(package.join("manifest.json")).map_err(|error| error.to_string())?;
    serde_json::from_slice(&bytes).map_err(|error| error.to_string())
}

fn read_chunks(
    package: &Path,
    chunks: &[ExportChunk],
) -> Result<BTreeMap<String, Vec<u8>>, String> {
    let mut grouped: BTreeMap<String, Vec<ExportChunk>> = BTreeMap::new();
    for chunk in chunks {
        grouped
            .entry(chunk.path.clone())
            .or_default()
            .push(chunk.clone());
    }
    let mut files = BTreeMap::new();
    for (path, mut entries) in grouped {
        entries.sort_by_key(|entry| entry.chunk_index);
        if entries.len() != entries[0].chunk_count as usize {
            return Err(format!("导出分卷不完整：{path}"));
        }
        let mut output = Vec::new();
        for (index, entry) in entries.iter().enumerate() {
            if entry.chunk_index != index as u32 {
                return Err(format!("导出分卷顺序错误：{path}"));
            }
            let volume_path = package.join(format!("volume-{:04}.ldt", entry.volume));
            let mut file = File::open(volume_path).map_err(|error| error.to_string())?;
            file.seek(SeekFrom::Start(entry.offset))
                .map_err(|error| error.to_string())?;
            let mut data = vec![0u8; entry.length as usize];
            file.read_exact(&mut data)
                .map_err(|error| error.to_string())?;
            if sha256_hex(&data) != entry.sha256 {
                return Err(format!("导出分卷校验失败：{path}"));
            }
            output.extend_from_slice(&data);
        }
        files.insert(path, output);
    }
    Ok(files)
}

pub fn import_account_export(
    db: Arc<AccountDatabase>,
    media_store: &EncryptedMediaStore,
    account_id: &str,
    package: &Path,
    passphrase: &str,
) -> Result<ImportInfo, String> {
    let envelope = read_manifest(package)?;
    let manifest = decrypt_manifest(&envelope, passphrase)?;
    if manifest.format != FORMAT || manifest.version != FORMAT_VERSION {
        return Err("不支持的导出包格式".to_string());
    }
    if manifest.account_id != account_id {
        return Err("导出包属于其他钉钉账号，不能导入当前账号".to_string());
    }
    let imported_key: [u8; 32] = STANDARD
        .decode(&manifest.account_key)
        .map_err(|error| error.to_string())?
        .try_into()
        .map_err(|_| "导出包账号密钥无效".to_string())?;
    let files = read_chunks(package, &manifest.files)?;
    let staging = package.join(format!(".import-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&staging).map_err(|error| error.to_string())?;
    let staging_media_root = staging.join("media");
    let imported_store =
        EncryptedMediaStore::new(&staging_media_root, &manifest.account_id, &imported_key);
    for (path, bytes) in &files {
        if path == "database.sqlite" {
            std::fs::write(staging.join("database.sqlite"), bytes)
                .map_err(|error| error.to_string())?;
        } else if let Some(relative) = path.strip_prefix("media/") {
            let destination = staging_media_root.join(relative);
            if let Some(parent) = destination.parent() {
                std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            }
            std::fs::write(destination, bytes).map_err(|error| error.to_string())?;
        }
    }
    let imported_db = AccountDatabase::open(
        staging.join("database.sqlite"),
        &imported_key,
        &manifest.account_id,
    )
    .map_err(|error| error.to_string())?;
    let mut imported_documents = 0u64;
    for key in imported_db
        .document_keys()
        .map_err(|error| error.to_string())?
    {
        if db
            .read_document(&key)
            .map_err(|error| error.to_string())?
            .is_none()
            && let Some(payload) = imported_db
                .read_document(&key)
                .map_err(|error| error.to_string())?
        {
            db.write_document(&key, &payload)
                .map_err(|error| error.to_string())?;
            imported_documents += 1;
        }
    }
    let mut imported_messages = 0u64;
    for message in imported_db
        .all_messages()
        .map_err(|error| error.to_string())?
    {
        if !db
            .message_exists(&message.message_id)
            .map_err(|error| error.to_string())?
        {
            db.upsert_message(&message)
                .map_err(|error| error.to_string())?;
            imported_messages += 1;
        }
    }
    let mut imported_media = 0u64;
    for media in imported_db
        .all_media_objects()
        .map_err(|error| error.to_string())?
    {
        if db.media(&media.object_id).is_err()
            && let Ok(bytes) = imported_store.read_bytes(&media.relative_path)
        {
            let stored = media_store
                .put_bytes(&bytes, &media.kind, &media.mime, &media.file_name)
                .map_err(|error| error.to_string())?;
            let current = MediaObject {
                object_id: stored.object_id,
                account_id: account_id.to_string(),
                sha256: stored.sha256,
                kind: stored.kind,
                mime: stored.mime,
                file_name: stored.file_name,
                size: stored.size,
                relative_path: stored.relative_path,
                created_at: now_iso(),
                source_deleted: media.source_deleted,
            };
            db.upsert_media(&current)
                .map_err(|error| error.to_string())?;
            imported_media += 1;
        }
    }
    for reference in imported_db
        .all_media_refs()
        .map_err(|error| error.to_string())?
    {
        db.add_media_ref(&reference)
            .map_err(|error| error.to_string())?;
    }
    let _ = std::fs::remove_dir_all(&staging);
    Ok(ImportInfo {
        imported_messages,
        imported_media,
        imported_documents,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{MediaReference, MessageRecord, now_iso};
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn encrypted_export_import_round_trip() {
        let dir = tempdir().unwrap();
        let key = [9u8; 32];
        let account_id = "account-export-test";
        let db = Arc::new(
            AccountDatabase::open(dir.path().join("source.sqlite"), &key, account_id).unwrap(),
        );
        db.write_document("settings", br#"{"auto_draft":true}"#)
            .unwrap();
        db.upsert_message(&MessageRecord {
            message_id: "m1".to_string(),
            conversation_id: "c1".to_string(),
            sender: "Alice".to_string(),
            sender_id: None,
            message_type: Some("text".to_string()),
            created_at: Some("2026-12-01T10:00:00Z".to_string()),
            text: "导出测试消息".to_string(),
            raw_json: json!({"messageId":"m1"}).to_string(),
            via_ai: false,
            is_system: false,
            remote_deleted: false,
        })
        .unwrap();
        let source_media_root = dir.path().join("source-media");
        let source_media = EncryptedMediaStore::new(&source_media_root, account_id, &key);
        let stored = source_media
            .put_bytes(b"test-image", "image", "image/png", "a.png")
            .unwrap();
        db.upsert_media(&MediaObject {
            object_id: stored.object_id.clone(),
            account_id: account_id.to_string(),
            sha256: stored.sha256,
            kind: stored.kind,
            mime: stored.mime,
            file_name: stored.file_name,
            size: stored.size,
            relative_path: stored.relative_path,
            created_at: now_iso(),
            source_deleted: false,
        })
        .unwrap();
        db.add_media_ref(&MediaReference {
            object_id: stored.object_id,
            message_id: "m1".to_string(),
            conversation_id: "c1".to_string(),
            sender: "Alice".to_string(),
            message_time: Some("2026-12-01T10:00:00Z".to_string()),
        })
        .unwrap();

        let export_root = dir.path().join("exports");
        let info = create_account_export(
            db.clone(),
            &source_media,
            account_id,
            &key,
            &export_root,
            "recovery-password",
        )
        .unwrap();
        assert!(Path::new(&info.package_dir).join("manifest.json").is_file());
        assert!(info.volumes >= 1);

        let target_db = Arc::new(
            AccountDatabase::open(dir.path().join("target.sqlite"), &key, account_id).unwrap(),
        );
        let target_media_root = dir.path().join("target-media");
        let target_media = EncryptedMediaStore::new(&target_media_root, account_id, &key);
        let imported = import_account_export(
            target_db.clone(),
            &target_media,
            account_id,
            Path::new(&info.package_dir),
            "recovery-password",
        )
        .unwrap();
        assert_eq!(imported.imported_messages, 1);
        assert_eq!(imported.imported_media, 1);
        assert_eq!(
            target_db.read_document("settings").unwrap().unwrap(),
            br#"{"auto_draft":true}"#
        );
        assert_eq!(target_db.all_messages().unwrap()[0].text, "导出测试消息");
        assert_eq!(
            target_media
                .read_bytes(&target_db.all_media_objects().unwrap()[0].relative_path)
                .unwrap(),
            b"test-image"
        );
    }
}

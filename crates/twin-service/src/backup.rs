use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use argon2::Argon2;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const BACKUP_FILES: &[&str] = &[
    "tasks.json",
    "memory.json",
    "settings.json",
    "persona.json",
    "persona_bootstrap.json",
    "persona_jobs.json",
    "observations.json",
    "noise_rules.json",
    "risk_rules.json",
    "approvals.json",
    "audit.jsonl",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupEnvelope {
    pub version: u32,
    pub schema_version: u32,
    pub created_at: DateTime<Utc>,
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
    pub plaintext_hash: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupInfo {
    pub file_name: String,
    pub size: u64,
    pub created_at: DateTime<Utc>,
}

fn backup_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("backups")
}

fn safe_backup_path(data_dir: &Path, file_name: &str) -> Result<PathBuf, String> {
    if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
        return Err("备份文件名非法".to_string());
    }
    let path = backup_dir(data_dir).join(file_name);
    if path.parent() != Some(backup_dir(data_dir).as_path()) {
        return Err("备份路径非法".to_string());
    }
    Ok(path)
}

fn derive_key(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|error| error.to_string())?;
    Ok(key)
}

fn hash(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

pub fn create_backup(data_dir: &Path, passphrase: &str) -> Result<BackupInfo, String> {
    if passphrase.trim().len() < 8 {
        return Err("备份密码至少 8 位".to_string());
    }
    let mut files = BTreeMap::new();
    for name in BACKUP_FILES {
        let path = data_dir.join(name);
        if path.exists() {
            let content = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
            files.insert((*name).to_string(), content);
        }
    }
    let plaintext = serde_json::to_vec(&files).map_err(|error| error.to_string())?;
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    let mut rng = rand::rng();
    rng.fill_bytes(&mut salt);
    rng.fill_bytes(&mut nonce_bytes);
    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|error| error.to_string())?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_ref())
        .map_err(|error| error.to_string())?;
    let envelope = BackupEnvelope {
        version: 1,
        schema_version: 1,
        created_at: Utc::now(),
        salt: STANDARD.encode(salt),
        nonce: STANDARD.encode(nonce_bytes),
        ciphertext: STANDARD.encode(ciphertext),
        plaintext_hash: hash(&plaintext),
    };
    let dir = backup_dir(data_dir);
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let stamp = Utc::now().format("%Y%m%d%H%M%S");
    let file_name = format!("lawliet-backup-{stamp}.json");
    let path = dir.join(&file_name);
    let payload = serde_json::to_vec_pretty(&envelope).map_err(|error| error.to_string())?;
    std::fs::write(&path, &payload).map_err(|error| error.to_string())?;
    Ok(BackupInfo {
        file_name,
        size: payload.len() as u64,
        created_at: envelope.created_at,
    })
}

pub fn list_backups(data_dir: &Path) -> Vec<BackupInfo> {
    let dir = backup_dir(data_dir);
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut items: Vec<BackupInfo> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.starts_with("lawliet-backup-") || !name.ends_with(".json") {
                return None;
            }
            let metadata = entry.metadata().ok()?;
            let created_at = metadata
                .modified()
                .ok()
                .map(DateTime::<Utc>::from)
                .unwrap_or_else(Utc::now);
            Some(BackupInfo {
                file_name: name,
                size: metadata.len(),
                created_at,
            })
        })
        .collect();
    items.sort_by_key(|item| std::cmp::Reverse(item.created_at));
    items
}

pub fn restore_backup(data_dir: &Path, file_name: &str, passphrase: &str) -> Result<(), String> {
    let path = safe_backup_path(data_dir, file_name)?;
    let raw = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let envelope: BackupEnvelope = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    let salt = STANDARD
        .decode(&envelope.salt)
        .map_err(|error| error.to_string())?;
    let nonce_bytes = STANDARD
        .decode(&envelope.nonce)
        .map_err(|error| error.to_string())?;
    let ciphertext = STANDARD
        .decode(&envelope.ciphertext)
        .map_err(|error| error.to_string())?;
    let key = derive_key(passphrase, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|error| error.to_string())?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let plaintext = cipher
        .decrypt(nonce, ciphertext.as_ref())
        .map_err(|_| "密码错误或备份损坏".to_string())?;
    if hash(&plaintext) != envelope.plaintext_hash {
        return Err("备份校验失败".to_string());
    }
    let files: BTreeMap<String, String> =
        serde_json::from_slice(&plaintext).map_err(|error| error.to_string())?;

    let snapshot_dir =
        backup_dir(data_dir).join(format!("pre-restore-{}", Utc::now().format("%Y%m%d%H%M%S")));
    std::fs::create_dir_all(&snapshot_dir).map_err(|error| error.to_string())?;
    for name in BACKUP_FILES {
        let source = data_dir.join(name);
        if source.exists() {
            let _ = std::fs::copy(&source, snapshot_dir.join(name));
        }
    }
    for (name, content) in files {
        if !BACKUP_FILES.contains(&name.as_str()) {
            continue;
        }
        std::fs::write(data_dir.join(name), content).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn delete_backup(data_dir: &Path, file_name: &str) -> Result<(), String> {
    let path = safe_backup_path(data_dir, file_name)?;
    std::fs::remove_file(path).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn seed(data_dir: &Path) {
        std::fs::write(data_dir.join("tasks.json"), r#"{"tasks":["one"]}"#).unwrap();
        std::fs::write(data_dir.join("settings.json"), r#"{"notifications":true}"#).unwrap();
        std::fs::write(data_dir.join("audit.jsonl"), "{\"event\":\"one\"}\n").unwrap();
        std::fs::write(data_dir.join("ignored.txt"), "not backed up").unwrap();
    }

    #[test]
    fn rejects_short_passphrase() {
        let dir = tempdir().unwrap();
        assert_eq!(
            create_backup(dir.path(), "short").unwrap_err(),
            "备份密码至少 8 位"
        );
    }

    #[test]
    fn backup_restore_round_trip_and_pre_restore_snapshot() {
        let dir = tempdir().unwrap();
        seed(dir.path());
        let backup = create_backup(dir.path(), "correct-password").unwrap();
        assert!(backup.size > 0);
        assert!(backup.file_name.starts_with("lawliet-backup-"));

        std::fs::write(dir.path().join("tasks.json"), r#"{"tasks":["modified"]}"#).unwrap();
        restore_backup(dir.path(), &backup.file_name, "correct-password").unwrap();

        assert_eq!(
            std::fs::read_to_string(dir.path().join("tasks.json")).unwrap(),
            r#"{"tasks":["one"]}"#
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join("settings.json")).unwrap(),
            r#"{"notifications":true}"#
        );
        let snapshots = std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .flatten()
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("pre-restore-")
            })
            .collect::<Vec<_>>();
        assert_eq!(snapshots.len(), 1);
        assert_eq!(
            std::fs::read_to_string(snapshots[0].path().join("tasks.json")).unwrap(),
            r#"{"tasks":["modified"]}"#
        );
    }

    #[test]
    fn wrong_password_and_tampered_file_are_rejected() {
        let dir = tempdir().unwrap();
        seed(dir.path());
        let backup = create_backup(dir.path(), "correct-password").unwrap();

        assert!(restore_backup(dir.path(), &backup.file_name, "wrong-password").is_err());

        let path = dir.path().join("backups").join(&backup.file_name);
        let mut envelope: BackupEnvelope =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        envelope.plaintext_hash = "tampered".to_string();
        std::fs::write(&path, serde_json::to_vec(&envelope).unwrap()).unwrap();
        assert!(restore_backup(dir.path(), &backup.file_name, "correct-password").is_err());
    }

    #[test]
    fn list_only_returns_backup_files_and_delete_removes_one() {
        let dir = tempdir().unwrap();
        seed(dir.path());
        let backup = create_backup(dir.path(), "correct-password").unwrap();
        std::fs::write(dir.path().join("backups/not-a-backup.txt"), "ignore").unwrap();

        let items = list_backups(dir.path());
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].file_name, backup.file_name);

        delete_backup(dir.path(), &backup.file_name).unwrap();
        assert!(list_backups(dir.path()).is_empty());
    }

    #[test]
    fn unsafe_backup_names_are_rejected() {
        let dir = tempdir().unwrap();
        seed(dir.path());
        let _ = create_backup(dir.path(), "correct-password").unwrap();

        assert_eq!(
            restore_backup(dir.path(), "../tasks.json", "correct-password").unwrap_err(),
            "备份文件名非法"
        );
        assert_eq!(
            delete_backup(dir.path(), "nested/file.json").unwrap_err(),
            "备份文件名非法"
        );
    }
}

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditRecord {
    pub audit_id: String,
    pub occurred_at: DateTime<Utc>,
    pub task_id: Option<String>,
    pub tool: String,
    pub object: String,
    pub risk_level: String,
    pub approval_id: Option<String>,
    pub status: String,
    pub summary: String,
    pub payload_hash: Option<String>,
    pub error: Option<String>,
}

pub struct AuditStore {
    path: PathBuf,
}

impl AuditStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    // 审计字段较多，集中传入可以保证一次写入完整记录
    #[allow(clippy::too_many_arguments)]
    pub fn record(
        &self,
        task_id: Option<String>,
        tool: impl Into<String>,
        object: impl Into<String>,
        risk_level: impl Into<String>,
        approval_id: Option<String>,
        status: impl Into<String>,
        summary: impl Into<String>,
        payload_hash: Option<String>,
        error: Option<String>,
    ) -> Result<AuditRecord, String> {
        let record = AuditRecord {
            audit_id: Uuid::new_v4().to_string(),
            occurred_at: Utc::now(),
            task_id,
            tool: tool.into(),
            object: object.into(),
            risk_level: risk_level.into(),
            approval_id,
            status: status.into(),
            summary: summary.into(),
            payload_hash,
            error,
        };
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .map_err(|error| error.to_string())?;
        let line = serde_json::to_string(&record).map_err(|error| error.to_string())?;
        writeln!(file, "{line}").map_err(|error| error.to_string())?;
        Ok(record)
    }

    pub fn list(&self, limit: usize) -> Vec<AuditRecord> {
        let Ok(raw) = std::fs::read_to_string(&self.path) else {
            return Vec::new();
        };
        let mut records: Vec<AuditRecord> = raw
            .lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect();
        records.reverse();
        records.truncate(limit.clamp(1, 1000));
        records
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn record(store: &AuditStore, summary: &str) -> AuditRecord {
        store
            .record(
                Some("task-1".to_string()),
                "dingtalk.calendar.create",
                "calendar:new",
                "L2",
                Some("approval-1".to_string()),
                "succeeded",
                summary,
                Some("hash".to_string()),
                None,
            )
            .unwrap()
    }

    #[test]
    fn records_are_appended_and_listed_newest_first() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("nested/audit.jsonl");
        let store = AuditStore::open(&path);

        record(&store, "first");
        record(&store, "second");

        assert!(path.is_file());
        let items = store.list(10);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].summary, "second");
        assert_eq!(items[1].summary, "first");
        assert_eq!(items[0].tool, "dingtalk.calendar.create");
        assert_eq!(items[0].risk_level, "L2");
    }

    #[test]
    fn list_limit_is_clamped_and_newest_records_selected() {
        let dir = tempdir().unwrap();
        let store = AuditStore::open(dir.path().join("audit.jsonl"));
        record(&store, "old");
        record(&store, "new");

        assert_eq!(store.list(0).len(), 1);
        assert_eq!(store.list(0)[0].summary, "new");
        assert_eq!(store.list(5000).len(), 2);
    }

    #[test]
    fn malformed_lines_are_skipped_and_missing_file_is_empty() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("audit.jsonl");
        let store = AuditStore::open(&path);
        assert!(store.list(10).is_empty());

        record(&store, "valid");
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(b"not-json\n")
            .unwrap();

        let items = store.list(10);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].summary, "valid");
    }
}

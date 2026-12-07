use crate::storage::JsonStore;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
#[cfg(test)]
use std::path::Path;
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
    store: JsonStore,
}

impl AuditStore {
    #[cfg(test)]
    pub fn open(path: impl AsRef<Path>) -> Self {
        Self::from_store(JsonStore::file(path))
    }

    pub fn from_store(store: JsonStore) -> Self {
        Self { store }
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
        let mut records = self.read_all();
        records.push(record.clone());
        let payload = serde_json::to_vec_pretty(&records).map_err(|error| error.to_string())?;
        self.store
            .write(&payload)
            .map_err(|error| error.to_string())?;
        Ok(record)
    }

    pub fn list(&self, limit: usize) -> Vec<AuditRecord> {
        let mut records = self.read_all();
        records.reverse();
        records.truncate(limit.clamp(1, 1000));
        records
    }

    fn read_all(&self) -> Vec<AuditRecord> {
        let Ok(Some(raw)) = self.store.read() else {
            return Vec::new();
        };
        serde_json::from_slice(&raw).unwrap_or_default()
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
    fn missing_file_is_empty_and_records_are_persisted() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("audit.json");
        let store = AuditStore::open(&path);
        assert!(store.list(10).is_empty());

        record(&store, "valid");

        let items = store.list(10);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].summary, "valid");
        assert!(path.is_file());
    }
}

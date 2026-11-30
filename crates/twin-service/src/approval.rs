use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApprovalRecord {
    pub approval_id: String,
    pub task_id: Option<String>,
    pub tool: String,
    pub object: String,
    pub payload_hash: String,
    pub risk_level: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub approved_at: Option<DateTime<Utc>>,
    pub rejected_at: Option<DateTime<Utc>>,
    pub used_at: Option<DateTime<Utc>>,
}

pub struct ApprovalStore {
    path: PathBuf,
    records: RwLock<Vec<ApprovalRecord>>,
}

impl ApprovalStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let records = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<ApprovalRecord>>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            records: RwLock::new(records),
        }
    }

    fn persist(&self, records: &[ApprovalRecord]) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(records).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn list(&self, status: Option<&str>) -> Vec<ApprovalRecord> {
        let Ok(records) = self.records.read() else {
            return Vec::new();
        };
        let now = Utc::now();
        records
            .iter()
            .filter(|record| status.map(|value| record.status == value).unwrap_or(true))
            .map(|record| {
                let mut record = record.clone();
                if record.status == "pending" && record.expires_at <= now {
                    record.status = "expired".to_string();
                }
                record
            })
            .collect()
    }

    pub fn create(
        &self,
        task_id: Option<String>,
        tool: String,
        object: String,
        payload: &Value,
        risk_level: String,
    ) -> Result<ApprovalRecord, String> {
        let now = Utc::now();
        let record = ApprovalRecord {
            approval_id: Uuid::new_v4().to_string(),
            task_id,
            tool,
            object,
            payload_hash: hash_payload(payload),
            risk_level,
            status: "pending".to_string(),
            created_at: now,
            expires_at: now + Duration::minutes(10),
            approved_at: None,
            rejected_at: None,
            used_at: None,
        };
        let mut records = self
            .records
            .write()
            .map_err(|_| "approval lock poisoned".to_string())?;
        records.push(record.clone());
        self.persist(&records)?;
        Ok(record)
    }

    pub fn approve(&self, approval_id: &str) -> Result<ApprovalRecord, String> {
        let mut records = self
            .records
            .write()
            .map_err(|_| "approval lock poisoned".to_string())?;
        let now = Utc::now();
        let record = records
            .iter_mut()
            .find(|record| record.approval_id == approval_id)
            .ok_or_else(|| "approval not found".to_string())?;
        if record.status != "pending" {
            return Err(format!("approval is {}", record.status));
        }
        if record.expires_at <= now {
            record.status = "expired".to_string();
            self.persist(&records)?;
            return Err("approval expired".to_string());
        }
        record.status = "approved".to_string();
        record.approved_at = Some(now);
        let result = record.clone();
        self.persist(&records)?;
        Ok(result)
    }

    pub fn reject(&self, approval_id: &str) -> Result<ApprovalRecord, String> {
        let mut records = self
            .records
            .write()
            .map_err(|_| "approval lock poisoned".to_string())?;
        let record = records
            .iter_mut()
            .find(|record| record.approval_id == approval_id)
            .ok_or_else(|| "approval not found".to_string())?;
        if record.status != "pending" {
            return Err(format!("approval is {}", record.status));
        }
        record.status = "rejected".to_string();
        record.rejected_at = Some(Utc::now());
        let result = record.clone();
        self.persist(&records)?;
        Ok(result)
    }

    pub fn consume(
        &self,
        approval_id: &str,
        tool: &str,
        object: &str,
        payload: &Value,
    ) -> Result<ApprovalRecord, String> {
        let mut records = self
            .records
            .write()
            .map_err(|_| "approval lock poisoned".to_string())?;
        let now = Utc::now();
        let record = records
            .iter_mut()
            .find(|record| record.approval_id == approval_id)
            .ok_or_else(|| "approval not found".to_string())?;
        if record.status != "approved" {
            return Err(format!("approval is {}", record.status));
        }
        if record.expires_at <= now {
            record.status = "expired".to_string();
            self.persist(&records)?;
            return Err("approval expired".to_string());
        }
        if record.tool != tool || record.object != object {
            return Err("approval target mismatch".to_string());
        }
        if record.payload_hash != hash_payload(payload) {
            return Err("approval payload changed".to_string());
        }
        record.status = "used".to_string();
        record.used_at = Some(now);
        let result = record.clone();
        self.persist(&records)?;
        Ok(result)
    }
}

fn canonicalize(value: &Value) -> Value {
    match value {
        Value::Object(object) => {
            let mut sorted = BTreeMap::new();
            for (key, item) in object {
                sorted.insert(key.clone(), canonicalize(item));
            }
            Value::Object(sorted.into_iter().collect())
        }
        Value::Array(items) => Value::Array(items.iter().map(canonicalize).collect()),
        other => other.clone(),
    }
}

pub fn hash_payload(value: &Value) -> String {
    let mut hasher = Sha256::new();
    hasher.update(serde_json::to_vec(&canonicalize(value)).unwrap_or_default());
    format!("{:x}", hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    fn create_pending(store: &ApprovalStore) -> ApprovalRecord {
        store
            .create(
                Some("task-1".to_string()),
                "dingtalk.calendar.create".to_string(),
                "calendar:new".to_string(),
                &json!({
                    "title": "评审",
                    "time": {"start": "2026-12-01T10:00:00Z", "end": "2026-12-01T11:00:00Z"}
                }),
                "L2".to_string(),
            )
            .expect("create approval")
    }

    #[test]
    fn payload_hash_is_canonical_for_object_key_order() {
        let left = json!({"b": 2, "a": {"y": 2, "x": 1}});
        let right = json!({"a": {"x": 1, "y": 2}, "b": 2});
        assert_eq!(hash_payload(&left), hash_payload(&right));
        assert_ne!(hash_payload(&left), hash_payload(&json!({"a": 1})));
    }

    #[test]
    fn create_persists_pending_approval() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("approvals.json");
        let store = ApprovalStore::open(&path);

        let record = create_pending(&store);

        assert_eq!(record.status, "pending");
        assert!(record.approved_at.is_none());
        assert!(record.expires_at > record.created_at);
        assert!(path.is_file());
        let reopened = ApprovalStore::open(&path);
        assert_eq!(reopened.list(None).len(), 1);
        assert_eq!(reopened.list(Some("pending")).len(), 1);
    }

    #[test]
    fn approved_approval_can_only_be_consumed_once() {
        let dir = tempdir().unwrap();
        let store = ApprovalStore::open(dir.path().join("approvals.json"));
        let record = create_pending(&store);
        let payload = json!({
            "title": "评审",
            "time": {"start": "2026-12-01T10:00:00Z", "end": "2026-12-01T11:00:00Z"}
        });

        let approved = store.approve(&record.approval_id).unwrap();
        assert_eq!(approved.status, "approved");
        let consumed = store
            .consume(
                &record.approval_id,
                "dingtalk.calendar.create",
                "calendar:new",
                &payload,
            )
            .unwrap();
        assert_eq!(consumed.status, "used");
        assert!(
            store
                .consume(
                    &record.approval_id,
                    "dingtalk.calendar.create",
                    "calendar:new",
                    &payload,
                )
                .is_err()
        );
        assert_eq!(store.list(Some("used")).len(), 1);
    }

    #[test]
    fn consume_rejects_target_and_payload_changes() {
        let dir = tempdir().unwrap();
        let store = ApprovalStore::open(dir.path().join("approvals.json"));
        let record = create_pending(&store);
        store.approve(&record.approval_id).unwrap();
        let payload = json!({
            "title": "评审",
            "time": {"start": "2026-12-01T10:00:00Z", "end": "2026-12-01T11:00:00Z"}
        });

        assert_eq!(
            store
                .consume(&record.approval_id, "other.tool", "calendar:new", &payload)
                .unwrap_err(),
            "approval target mismatch"
        );
        assert_eq!(
            store
                .consume(
                    &record.approval_id,
                    "dingtalk.calendar.create",
                    "calendar:new",
                    &json!({"title": "已修改"})
                )
                .unwrap_err(),
            "approval payload changed"
        );
    }

    #[test]
    fn rejected_approval_cannot_be_approved() {
        let dir = tempdir().unwrap();
        let store = ApprovalStore::open(dir.path().join("approvals.json"));
        let record = create_pending(&store);

        let rejected = store.reject(&record.approval_id).unwrap();
        assert_eq!(rejected.status, "rejected");
        assert!(rejected.rejected_at.is_some());
        assert_eq!(
            store.approve(&record.approval_id).unwrap_err(),
            "approval is rejected"
        );
    }

    #[test]
    fn expired_approval_is_marked_and_rejected() {
        let dir = tempdir().unwrap();
        let store = ApprovalStore::open(dir.path().join("approvals.json"));
        let record = create_pending(&store);
        {
            let mut records = store.records.write().unwrap();
            records[0].expires_at = Utc::now() - Duration::seconds(1);
        }

        assert_eq!(
            store.approve(&record.approval_id).unwrap_err(),
            "approval expired"
        );
        assert_eq!(store.list(None)[0].status, "expired");
    }

    #[test]
    fn missing_approval_returns_not_found() {
        let dir = tempdir().unwrap();
        let store = ApprovalStore::open(dir.path().join("approvals.json"));
        assert_eq!(store.approve("missing").unwrap_err(), "approval not found");
    }
}

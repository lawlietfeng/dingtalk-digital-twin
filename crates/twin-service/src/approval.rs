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

use std::path::{Path, PathBuf};
use std::sync::RwLock;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Observation {
    pub id: String,
    pub conversation_id: String,
    pub conversation_name: String,
    pub message_id: String,
    pub sender: String,
    pub sender_open_dingtalk_id: String,
    pub content: String,
    pub create_time: String,
    pub status: String,
    pub reason: String,
    pub created_at: DateTime<Utc>,
}

pub struct ObservationStore {
    path: PathBuf,
    items: RwLock<Vec<Observation>>,
}

impl ObservationStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let items = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<Observation>>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            items: RwLock::new(items),
        }
    }

    fn persist(&self, items: &[Observation]) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(items).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn list(&self, limit: usize) -> Vec<Observation> {
        let items = self
            .items
            .read()
            .map(|value| value.clone())
            .unwrap_or_default();
        items.into_iter().rev().take(limit).collect()
    }

    /// 只返回仍需处理的观察项，已忽略或已转任务的记录不再展示。
    pub fn list_active(&self, limit: usize) -> Vec<Observation> {
        let items = self
            .items
            .read()
            .map(|value| value.clone())
            .unwrap_or_default();
        items
            .into_iter()
            .rev()
            .filter(|item| !matches!(item.status.as_str(), "dismissed" | "ignored" | "promoted"))
            .take(limit)
            .collect()
    }

    pub fn has_message(&self, conversation_id: &str, message_id: &str) -> bool {
        self.items
            .read()
            .map(|items| {
                items.iter().any(|item| {
                    item.conversation_id == conversation_id && item.message_id == message_id
                })
            })
            .unwrap_or(false)
    }

    pub fn promote_by_message(&self, conversation_id: &str, message_id: &str) {
        if let Ok(mut items) = self.items.write() {
            for item in items.iter_mut() {
                if item.conversation_id == conversation_id && item.message_id == message_id {
                    item.status = "promoted".to_string();
                }
            }
            let _ = self.persist(&items);
        }
    }

    pub fn add(&self, mut observation: Observation) -> Result<Observation, String> {
        if observation.id.is_empty() {
            observation.id = Uuid::new_v4().to_string();
        }
        let mut items = self.items.write().map_err(|error| error.to_string())?;
        items.push(observation.clone());
        if items.len() > 2000 {
            let drain = items.len() - 2000;
            items.drain(0..drain);
        }
        self.persist(&items)?;
        Ok(observation)
    }

    pub fn set_status(&self, id: &str, status: &str) -> Result<Observation, String> {
        let mut items = self.items.write().map_err(|error| error.to_string())?;
        let item = items
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or_else(|| format!("observation not found: {id}"))?;
        item.status = status.to_string();
        let updated = item.clone();
        self.persist(&items)?;
        Ok(updated)
    }

    pub fn set_analysis(
        &self,
        id: &str,
        status: &str,
        reason: &str,
    ) -> Result<Observation, String> {
        let mut items = self.items.write().map_err(|error| error.to_string())?;
        let item = items
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or_else(|| format!("observation not found: {id}"))?;
        item.status = status.to_string();
        item.reason = reason.to_string();
        let updated = item.clone();
        self.persist(&items)?;
        Ok(updated)
    }
    pub fn get(&self, id: &str) -> Option<Observation> {
        self.items
            .read()
            .ok()
            .and_then(|items| items.iter().find(|item| item.id == id).cloned())
    }
}

/// 规则版分诊：先解决“是否可能与我有关”，模型分析后续接入。
pub fn triage(content: &str, my_name: &str) -> (&'static str, String) {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return ("ignore", "空消息".to_string());
    }
    if !my_name.is_empty() && (trimmed.contains(my_name) || trimmed.contains("林锋")) {
        return ("related", "提到你".to_string());
    }
    if trimmed.contains('?')
        || trimmed.contains('？')
        || trimmed.contains("吗")
        || trimmed.contains("请问")
        || trimmed.contains("麻烦")
        || trimmed.contains("帮忙")
    {
        return ("candidate", "包含提问或请求".to_string());
    }
    ("ignore", "无明显指向".to_string())
}

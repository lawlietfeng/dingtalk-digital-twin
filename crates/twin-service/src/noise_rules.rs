use crate::storage::JsonStore;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
#[cfg(test)]
use std::path::Path;
use std::sync::RwLock;

/// 会话级噪音规则。conversation_id 是唯一键，名称只用于界面展示。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoiseRule {
    pub conversation_id: String,
    #[serde(default)]
    pub conversation_name: String,
    pub created_at: DateTime<Utc>,
}

pub struct NoiseRuleStore {
    store: JsonStore,
    rules: RwLock<HashMap<String, NoiseRule>>,
}

impl NoiseRuleStore {
    #[cfg(test)]
    pub fn open(path: impl AsRef<Path>) -> Self {
        Self::from_store(JsonStore::file(path))
    }

    pub fn from_store(store: JsonStore) -> Self {
        let rules = store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice::<Vec<NoiseRule>>(&raw).ok())
            .unwrap_or_default()
            .into_iter()
            .map(|rule| (rule.conversation_id.clone(), rule))
            .collect();
        Self {
            store,
            rules: RwLock::new(rules),
        }
    }

    fn persist(&self, rules: &HashMap<String, NoiseRule>) -> Result<(), String> {
        let mut items: Vec<NoiseRule> = rules.values().cloned().collect();
        items.sort_by_key(|rule| std::cmp::Reverse(rule.created_at));
        let payload = serde_json::to_vec_pretty(&items).map_err(|error| error.to_string())?;
        self.store
            .write(&payload)
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn list(&self) -> Vec<NoiseRule> {
        let mut items: Vec<NoiseRule> = self
            .rules
            .read()
            .map(|rules| rules.values().cloned().collect())
            .unwrap_or_default();
        items.sort_by_key(|rule| std::cmp::Reverse(rule.created_at));
        items
    }

    pub fn contains(&self, conversation_id: &str) -> bool {
        self.rules
            .read()
            .map(|rules| rules.contains_key(conversation_id))
            .unwrap_or(false)
    }

    pub fn ignored_ids(&self) -> HashSet<String> {
        self.rules
            .read()
            .map(|rules| rules.keys().cloned().collect())
            .unwrap_or_default()
    }

    /// 新增或更新规则，按 conversation_id 幂等。
    pub fn add(&self, conversation_id: &str, conversation_name: &str) -> Result<NoiseRule, String> {
        if conversation_id.trim().is_empty() {
            return Err("conversation_id 不能为空".to_string());
        }
        let mut rules = self.rules.write().map_err(|error| error.to_string())?;
        let rule = if let Some(existing) = rules.get_mut(conversation_id) {
            if !conversation_name.trim().is_empty() {
                existing.conversation_name = conversation_name.trim().to_string();
            }
            existing.clone()
        } else {
            let rule = NoiseRule {
                conversation_id: conversation_id.to_string(),
                conversation_name: conversation_name.trim().to_string(),
                created_at: Utc::now(),
            };
            rules.insert(conversation_id.to_string(), rule.clone());
            rule
        };
        self.persist(&rules)?;
        Ok(rule)
    }

    /// 删除规则，返回是否真的删除了一条。
    pub fn remove(&self, conversation_id: &str) -> Result<bool, String> {
        let mut rules = self.rules.write().map_err(|error| error.to_string())?;
        let removed = rules.remove(conversation_id).is_some();
        if removed {
            self.persist(&rules)?;
        }
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn add_is_idempotent_and_persists() {
        let dir = std::env::temp_dir().join(format!("twin-noise-rules-{}", uuid::Uuid::new_v4()));
        let path = dir.join("noise_rules.json");
        {
            let store = NoiseRuleStore::open(&path);
            let rule = store.add("cid", "群").unwrap();
            assert_eq!(rule.conversation_id, "cid");
            assert!(store.contains("cid"));
            store.add("cid", "群二").unwrap();
            assert_eq!(store.list().len(), 1);
            assert_eq!(store.list()[0].conversation_name, "群二");
        }
        let reopened = NoiseRuleStore::open(&path);
        assert!(reopened.contains("cid"));
        assert!(reopened.remove("cid").unwrap());
        assert!(!reopened.contains("cid"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_conversation_id_is_rejected() {
        let store = NoiseRuleStore::open(std::env::temp_dir().join("twin-noise-rules-empty.json"));
        assert!(store.add("  ", "群").is_err());
    }
}

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelationshipFeedback {
    pub feedback_id: String,
    pub task_id: String,
    pub target_id: String,
    pub verdict: String,
    pub content: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RelationshipFeedbackSummary {
    pub total: usize,
    pub like: usize,
    pub not_like: usize,
    pub like_rate: f32,
    pub recent_7d_like: usize,
    pub recent_7d_not_like: usize,
    pub previous_7d_like: usize,
    pub previous_7d_not_like: usize,
    pub trend: String,
    pub last_feedback_at: Option<DateTime<Utc>>,
}

pub struct RelationshipFeedbackStore {
    path: PathBuf,
    items: RwLock<Vec<RelationshipFeedback>>,
}

impl RelationshipFeedbackStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let items = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<RelationshipFeedback>>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            items: RwLock::new(items),
        }
    }

    fn persist(&self, items: &[RelationshipFeedback]) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(items).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn create(
        &self,
        task_id: &str,
        target_id: &str,
        verdict: &str,
        content: &str,
    ) -> Result<RelationshipFeedback, String> {
        let item = RelationshipFeedback {
            feedback_id: Uuid::new_v4().to_string(),
            task_id: task_id.to_string(),
            target_id: target_id.to_string(),
            verdict: verdict.to_string(),
            content: content.chars().take(2000).collect(),
            created_at: Utc::now(),
        };
        let mut items = self
            .items
            .write()
            .map_err(|_| "relationship feedback lock poisoned".to_string())?;
        items.push(item.clone());
        self.persist(&items)?;
        Ok(item)
    }

    pub fn summary(&self) -> RelationshipFeedbackSummary {
        let Ok(items) = self.items.read() else {
            return RelationshipFeedbackSummary {
                total: 0,
                like: 0,
                not_like: 0,
                like_rate: 0.5,
                recent_7d_like: 0,
                recent_7d_not_like: 0,
                previous_7d_like: 0,
                previous_7d_not_like: 0,
                trend: "insufficient".to_string(),
                last_feedback_at: None,
            };
        };
        let like = items.iter().filter(|item| item.verdict == "like").count();
        let not_like = items
            .iter()
            .filter(|item| item.verdict == "not_like")
            .count();
        let now = Utc::now();
        let recent_cutoff = now - chrono::Duration::days(7);
        let previous_cutoff = now - chrono::Duration::days(14);
        let recent: Vec<_> = items
            .iter()
            .filter(|item| item.created_at >= recent_cutoff)
            .collect();
        let previous: Vec<_> = items
            .iter()
            .filter(|item| item.created_at >= previous_cutoff && item.created_at < recent_cutoff)
            .collect();
        let recent_like = recent.iter().filter(|item| item.verdict == "like").count();
        let recent_not_like = recent
            .iter()
            .filter(|item| item.verdict == "not_like")
            .count();
        let previous_like = previous
            .iter()
            .filter(|item| item.verdict == "like")
            .count();
        let previous_not_like = previous
            .iter()
            .filter(|item| item.verdict == "not_like")
            .count();
        // 样本太少时不做趋势判断，避免把噪音当成变化。
        let trend = if recent.len() < 5 {
            "insufficient".to_string()
        } else if previous.len() < 5 {
            "new".to_string()
        } else {
            let recent_rate = (recent_like + 1) as f32 / (recent.len() + 2) as f32;
            let previous_rate = (previous_like + 1) as f32 / (previous.len() + 2) as f32;
            if recent_rate - previous_rate > 0.1 {
                "improving".to_string()
            } else if previous_rate - recent_rate > 0.1 {
                "declining".to_string()
            } else {
                "stable".to_string()
            }
        };
        RelationshipFeedbackSummary {
            total: items.len(),
            like,
            not_like,
            like_rate: (like + 1) as f32 / (items.len() + 2) as f32,
            recent_7d_like: recent_like,
            recent_7d_not_like: recent_not_like,
            previous_7d_like: previous_like,
            previous_7d_not_like: previous_not_like,
            trend,
            last_feedback_at: items.iter().map(|item| item.created_at).max(),
        }
    }

    pub fn list(&self, limit: usize) -> Vec<RelationshipFeedback> {
        let Ok(items) = self.items.read() else {
            return Vec::new();
        };
        items.iter().rev().take(limit).cloned().collect()
    }
}

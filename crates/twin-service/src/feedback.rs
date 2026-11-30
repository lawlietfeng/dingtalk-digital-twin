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

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn item(verdict: &str, days_ago: i64) -> RelationshipFeedback {
        RelationshipFeedback {
            feedback_id: Uuid::new_v4().to_string(),
            task_id: "task".to_string(),
            target_id: "person:alice".to_string(),
            verdict: verdict.to_string(),
            content: String::new(),
            created_at: Utc::now() - chrono::Duration::days(days_ago),
        }
    }

    fn store_with(
        items: Vec<RelationshipFeedback>,
    ) -> (tempfile::TempDir, RelationshipFeedbackStore) {
        let dir = tempdir().unwrap();
        let store = RelationshipFeedbackStore::open(dir.path().join("feedback.json"));
        *store.items.write().unwrap() = items;
        store.persist(&store.items.read().unwrap()).unwrap();
        (dir, store)
    }

    #[test]
    fn create_truncates_content_and_persists() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("feedback.json");
        let store = RelationshipFeedbackStore::open(&path);
        let content = "好".repeat(2100);

        let created = store
            .create("task-1", "person:alice", "like", &content)
            .unwrap();
        assert_eq!(created.content.chars().count(), 2000);
        assert_eq!(store.list(10).len(), 1);
        assert!(path.is_file());

        let reopened = RelationshipFeedbackStore::open(&path);
        assert_eq!(reopened.list(10)[0].feedback_id, created.feedback_id);
    }

    #[test]
    fn summary_counts_and_smooths_like_rate() {
        let (_dir, store) = store_with(vec![item("like", 1), item("like", 2), item("not_like", 3)]);

        let summary = store.summary();
        assert_eq!(summary.total, 3);
        assert_eq!(summary.like, 2);
        assert_eq!(summary.not_like, 1);
        assert!((summary.like_rate - 0.6).abs() < f32::EPSILON);
        assert_eq!(summary.trend, "insufficient");
    }

    #[test]
    fn trend_requires_five_recent_samples_then_marks_new() {
        let (_dir, store) = store_with(vec![item("like", 1)]);
        assert_eq!(store.summary().trend, "insufficient");

        let recent = (0..5).map(|_| item("like", 1)).collect::<Vec<_>>();
        let (_dir2, store2) = store_with(recent);
        assert_eq!(store2.summary().trend, "new");
    }

    #[test]
    fn trend_marks_improving_and_declining() {
        let mut improving = (0..5).map(|_| item("like", 1)).collect::<Vec<_>>();
        improving.extend((0..5).map(|_| item("not_like", 8)));
        let (_dir, store) = store_with(improving);
        assert_eq!(store.summary().trend, "improving");

        let mut declining = (0..5).map(|_| item("not_like", 1)).collect::<Vec<_>>();
        declining.extend((0..5).map(|_| item("like", 8)));
        let (_dir2, store2) = store_with(declining);
        assert_eq!(store2.summary().trend, "declining");
    }

    #[test]
    fn list_returns_newest_first_and_respects_limit() {
        let (_dir, store) = store_with(vec![item("like", 5), item("not_like", 2), item("like", 1)]);

        let items = store.list(2);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].verdict, "like");
        assert_eq!(items[1].verdict, "not_like");
    }
}

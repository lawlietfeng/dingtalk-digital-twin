use crate::persona::ConversationProfile;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use uuid::Uuid;

const JOB_RETENTION_DAYS: i64 = 30;
const JOB_MAX_ITEMS: usize = 20;

fn value_to_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(value) => value.clone(),
        Value::Array(items) => items
            .iter()
            .map(value_to_text)
            .filter(|value| !value.trim().is_empty())
            .collect::<Vec<_>>()
            .join("；"),
        Value::Object(map) => map
            .values()
            .map(value_to_text)
            .filter(|value| !value.trim().is_empty())
            .collect::<Vec<_>>()
            .join("；"),
        other => other.to_string(),
    }
}

/// 模型有时会把字符串字段返回成数组，这里统一收敛为文本。
pub fn deserialize_flexible_text<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(value_to_text(&value))
}

/// 兼容字符串、数组两种话题输出。
pub fn deserialize_flexible_list<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    let items = match value {
        Value::Array(items) => items
            .iter()
            .map(value_to_text)
            .filter(|value| !value.trim().is_empty())
            .collect::<Vec<_>>(),
        Value::String(value) => value
            .split(['、', ',', '，', ';', '；'])
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>(),
        Value::Null => Vec::new(),
        other => vec![value_to_text(&other)],
    };
    Ok(items)
}
/// 单批消息的模型观察结果，用于最终合成会话画像。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ProfileChunkObservation {
    #[serde(default)]
    pub chunk_index: u32,
    #[serde(default)]
    pub time_range: String,
    #[serde(default)]
    pub message_count: u32,
    #[serde(default, deserialize_with = "deserialize_flexible_text")]
    pub relationship_signals: String,
    #[serde(default, deserialize_with = "deserialize_flexible_text")]
    pub tone: String,
    #[serde(default, deserialize_with = "deserialize_flexible_list")]
    pub topics: Vec<String>,
    #[serde(default, deserialize_with = "deserialize_flexible_text")]
    pub commitments: String,
    #[serde(default, deserialize_with = "deserialize_flexible_text")]
    pub boundaries: String,
    #[serde(default, deserialize_with = "deserialize_flexible_text")]
    pub changes: String,
    #[serde(default)]
    pub failed: bool,
    #[serde(default)]
    pub learning_message_ids: Vec<String>,
}

/// 会话画像生成任务。页面切换、服务重启后仍可查看进度。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationProfileJob {
    pub job_id: String,
    pub conversation_id: String,
    #[serde(default)]
    pub conversation_name: String,
    #[serde(default)]
    pub conversation_kind: String,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub requested_limit: Option<u32>,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub stage: String,
    #[serde(default)]
    pub total_messages: u32,
    #[serde(default)]
    pub analyzable_messages: u32,
    #[serde(default)]
    pub pages_read: u32,
    #[serde(default)]
    pub batches_total: u32,
    #[serde(default)]
    pub batches_done: u32,
    #[serde(default)]
    pub batches_failed: u32,
    #[serde(default)]
    pub coverage: String,
    #[serde(default)]
    pub paging_complete: bool,
    #[serde(default)]
    pub restart_count: u32,
    #[serde(default)]
    pub page_token: Option<String>,
    #[serde(default)]
    pub chunks: Vec<ProfileChunkObservation>,
    #[serde(default)]
    pub result: Option<ConversationProfile>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub started_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub finished_at: Option<DateTime<Utc>>,
    #[serde(default = "Utc::now")]
    pub updated_at: DateTime<Utc>,
}

impl ConversationProfileJob {
    pub fn new(
        conversation_id: String,
        conversation_name: String,
        conversation_kind: String,
        mode: String,
        requested_limit: Option<u32>,
        model: String,
    ) -> Self {
        Self {
            job_id: Uuid::new_v4().to_string(),
            conversation_id,
            conversation_name,
            conversation_kind,
            mode,
            requested_limit,
            status: "queued".to_string(),
            stage: "等待开始".to_string(),
            total_messages: 0,
            analyzable_messages: 0,
            pages_read: 0,
            batches_total: 0,
            batches_done: 0,
            batches_failed: 0,
            coverage: String::new(),
            paging_complete: false,
            restart_count: 0,
            page_token: None,
            chunks: Vec::new(),
            result: None,
            error: None,
            model,
            started_at: None,
            finished_at: None,
            updated_at: Utc::now(),
        }
    }

    pub fn is_terminal(&self) -> bool {
        matches!(self.status.as_str(), "ready" | "failed" | "canceled")
    }
}

pub struct ConversationProfileJobStore {
    path: PathBuf,
    jobs: RwLock<HashMap<String, ConversationProfileJob>>,
}

impl ConversationProfileJobStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let jobs = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<ConversationProfileJob>>(&raw).ok())
            .unwrap_or_default()
            .into_iter()
            .map(|job| (job.job_id.clone(), job))
            .collect();
        Self {
            path,
            jobs: RwLock::new(jobs),
        }
    }

    fn persist(&self, jobs: &HashMap<String, ConversationProfileJob>) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let mut items: Vec<ConversationProfileJob> = jobs.values().cloned().collect();
        items.sort_by_key(|job| std::cmp::Reverse(job.updated_at));
        let payload = serde_json::to_vec_pretty(&items).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    fn prune(&self, jobs: &mut HashMap<String, ConversationProfileJob>) {
        let cutoff = Utc::now() - Duration::days(JOB_RETENTION_DAYS);
        let mut items: Vec<ConversationProfileJob> = jobs.values().cloned().collect();
        items.sort_by_key(|job| std::cmp::Reverse(job.updated_at));
        let mut keep = HashMap::new();
        for job in items {
            if keep.len() >= JOB_MAX_ITEMS {
                break;
            }
            if job.is_terminal() && job.updated_at < cutoff {
                continue;
            }
            keep.insert(job.job_id.clone(), job);
        }
        *jobs = keep;
    }

    pub fn create(&self, job: ConversationProfileJob) -> Result<ConversationProfileJob, String> {
        let mut jobs = self.jobs.write().map_err(|error| error.to_string())?;
        jobs.insert(job.job_id.clone(), job.clone());
        self.prune(&mut jobs);
        self.persist(&jobs)?;
        Ok(job)
    }

    pub fn get(&self, job_id: &str) -> Option<ConversationProfileJob> {
        self.jobs
            .read()
            .ok()
            .and_then(|jobs| jobs.get(job_id).cloned())
    }

    pub fn update(
        &self,
        mut job: ConversationProfileJob,
    ) -> Result<ConversationProfileJob, String> {
        job.updated_at = Utc::now();
        let mut jobs = self.jobs.write().map_err(|error| error.to_string())?;
        jobs.insert(job.job_id.clone(), job.clone());
        self.prune(&mut jobs);
        self.persist(&jobs)?;
        Ok(job)
    }

    pub fn latest_by_conversation(&self, conversation_id: &str) -> Option<ConversationProfileJob> {
        self.jobs.read().ok().and_then(|jobs| {
            jobs.values()
                .filter(|job| job.conversation_id == conversation_id)
                .max_by_key(|job| job.updated_at)
                .cloned()
        })
    }

    pub fn list(&self, limit: usize) -> Vec<ConversationProfileJob> {
        let mut items: Vec<ConversationProfileJob> = self
            .jobs
            .read()
            .map(|jobs| jobs.values().cloned().collect())
            .unwrap_or_default();
        items.sort_by_key(|job| std::cmp::Reverse(job.updated_at));
        items.truncate(limit.clamp(1, 100));
        items
    }
    pub fn active(&self) -> Option<ConversationProfileJob> {
        self.jobs.read().ok().and_then(|jobs| {
            jobs.values()
                .filter(|job| matches!(job.status.as_str(), "queued" | "running"))
                .max_by_key(|job| job.updated_at)
                .cloned()
        })
    }

    /// 服务重启时把未完成任务标记为暂停，保留 page token 和已完成批次。
    pub fn mark_interrupted(&self) -> Result<(), String> {
        let mut jobs = self.jobs.write().map_err(|error| error.to_string())?;
        let mut changed = false;
        for job in jobs.values_mut() {
            if matches!(job.status.as_str(), "queued" | "running") {
                job.status = "interrupted".to_string();
                job.stage = "服务重启，任务已暂停".to_string();
                job.updated_at = Utc::now();
                changed = true;
            }
        }
        if changed {
            self.persist(&jobs)?;
        }
        Ok(())
    }

    pub fn cancel(&self, job_id: &str) -> Result<ConversationProfileJob, String> {
        let mut jobs = self.jobs.write().map_err(|error| error.to_string())?;
        let job = jobs
            .get_mut(job_id)
            .ok_or_else(|| format!("生成任务不存在：{job_id}"))?;
        if job.is_terminal() {
            return Ok(job.clone());
        }
        job.status = "canceled".to_string();
        job.stage = "已取消".to_string();
        job.finished_at = Some(Utc::now());
        job.updated_at = Utc::now();
        let updated = job.clone();
        self.persist(&jobs)?;
        Ok(updated)
    }

    pub fn resume(&self, job_id: &str) -> Result<ConversationProfileJob, String> {
        let mut jobs = self.jobs.write().map_err(|error| error.to_string())?;
        let job = jobs
            .get_mut(job_id)
            .ok_or_else(|| format!("生成任务不存在：{job_id}"))?;
        if job.status == "canceled" {
            return Err("任务已取消，不能继续".to_string());
        }
        if job.status == "ready" {
            return Err("任务已完成".to_string());
        }
        job.status = "queued".to_string();
        job.stage = "等待恢复".to_string();
        job.error = None;
        job.finished_at = None;
        job.updated_at = Utc::now();
        let updated = job.clone();
        self.persist(&jobs)?;
        Ok(updated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn job_store_persists_and_marks_interrupted() {
        let dir = std::env::temp_dir().join(format!("twin-persona-jobs-{}", Uuid::new_v4()));
        let path = dir.join("persona_jobs.json");
        {
            let store = ConversationProfileJobStore::open(&path);
            let mut job = ConversationProfileJob::new(
                "cid".to_string(),
                "测试群".to_string(),
                "group".to_string(),
                "full".to_string(),
                None,
                "test-model".to_string(),
            );
            job.status = "running".to_string();
            store.create(job.clone()).unwrap();
            store.update(job).unwrap();
        }
        let store = ConversationProfileJobStore::open(&path);
        store.mark_interrupted().unwrap();
        let job = store.latest_by_conversation("cid").unwrap();
        assert_eq!(job.status, "interrupted");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn latest_job_wins() {
        let dir = std::env::temp_dir().join(format!("twin-persona-jobs-{}", Uuid::new_v4()));
        let path = dir.join("persona_jobs.json");
        let store = ConversationProfileJobStore::open(&path);
        let first = ConversationProfileJob::new(
            "cid".to_string(),
            "测试".to_string(),
            "person".to_string(),
            "quick".to_string(),
            Some(100),
            "m".to_string(),
        );
        store.create(first).unwrap();
        let second = ConversationProfileJob::new(
            "cid".to_string(),
            "测试".to_string(),
            "person".to_string(),
            "standard".to_string(),
            Some(500),
            "m".to_string(),
        );
        store.create(second.clone()).unwrap();
        assert_eq!(
            store.latest_by_conversation("cid").unwrap().job_id,
            second.job_id
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn flexible_fields_accept_arrays() {
        let raw =
            r#"{"relationship_signals":["直接","技术化"],"topics":"协作、验收","failed":false}"#;
        let observation: ProfileChunkObservation = serde_json::from_str(raw).unwrap();
        assert_eq!(observation.relationship_signals, "直接；技术化");
        assert_eq!(observation.topics, vec!["协作", "验收"]);
    }
}

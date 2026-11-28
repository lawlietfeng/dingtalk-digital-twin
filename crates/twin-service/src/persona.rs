use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GlobalPersona {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub tone: String,
    #[serde(default)]
    pub principles: String,
    #[serde(default)]
    pub boundaries: String,
    #[serde(default)]
    pub signature: String,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

impl GlobalPersona {
    /// 首次启动判断：所有可编辑字段都为空时视为未初始化。
    pub fn is_empty(&self) -> bool {
        self.name.trim().is_empty()
            && self.tone.trim().is_empty()
            && self.principles.trim().is_empty()
            && self.boundaries.trim().is_empty()
            && self.signature.trim().is_empty()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ConversationProfile {
    #[serde(default)]
    pub conversation_id: String,
    #[serde(default)]
    pub relationship: String,
    #[serde(default)]
    pub tone: String,
    #[serde(default)]
    pub notes: String,
    /// 来源：manual / ai；旧数据为空时按手工处理。
    #[serde(default)]
    pub source: String,
    /// AI 生成时间；手工编辑时为空。
    #[serde(default)]
    pub generated_at: Option<DateTime<Utc>>,
    /// 实际参与分析的可分析消息数。
    #[serde(default)]
    pub message_count: u32,
    /// 实际尝试的批次数。
    #[serde(default)]
    pub batch_count: u32,
    /// 覆盖范围：complete / partial。
    #[serde(default)]
    pub coverage: String,
    /// 生成所用模型。
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PersonaFile {
    #[serde(default)]
    global: GlobalPersona,
    #[serde(default)]
    conversations: HashMap<String, ConversationProfile>,
}

pub struct PersonaStore {
    path: PathBuf,
    data: RwLock<PersonaFile>,
}

impl PersonaStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let data = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersonaFile>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            data: RwLock::new(data),
        }
    }

    fn persist(&self, data: &PersonaFile) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(data).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn global(&self) -> GlobalPersona {
        self.data
            .read()
            .map(|value| value.global.clone())
            .unwrap_or_default()
    }

    pub fn set_global(&self, mut persona: GlobalPersona) -> Result<GlobalPersona, String> {
        persona.updated_at = Some(Utc::now());
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.global = persona.clone();
        self.persist(&data)?;
        Ok(persona)
    }

    pub fn conversation(&self, conversation_id: &str) -> Option<ConversationProfile> {
        self.data
            .read()
            .ok()
            .and_then(|value| value.conversations.get(conversation_id).cloned())
    }

    pub fn set_conversation(
        &self,
        conversation_id: &str,
        mut profile: ConversationProfile,
    ) -> Result<ConversationProfile, String> {
        profile.conversation_id = conversation_id.to_string();
        profile.updated_at = Some(Utc::now());
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.conversations
            .insert(conversation_id.to_string(), profile.clone());
        self.persist(&data)?;
        Ok(profile)
    }

    pub fn conversations(&self) -> Vec<ConversationProfile> {
        self.data
            .read()
            .map(|value| value.conversations.values().cloned().collect())
            .unwrap_or_default()
    }
}

fn default_bootstrap_status() -> String {
    "idle".to_string()
}

/// 首次人设初始化任务的状态和结果。
/// 结果会落盘，应用重启后仍可查看，不会丢进度。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonaBootstrap {
    #[serde(default = "default_bootstrap_status")]
    pub status: String,
    #[serde(default)]
    pub stage: String,
    #[serde(default)]
    pub sampled_conversations: u32,
    #[serde(default)]
    pub total_conversations: u32,
    #[serde(default)]
    pub sampled_messages: u32,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub started_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub finished_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub applied: bool,
    #[serde(default)]
    pub global: Option<GlobalPersona>,
    #[serde(default)]
    pub conversations: Vec<ConversationProfile>,
}

impl Default for PersonaBootstrap {
    fn default() -> Self {
        Self {
            status: default_bootstrap_status(),
            stage: String::new(),
            sampled_conversations: 0,
            total_conversations: 0,
            sampled_messages: 0,
            error: None,
            started_at: None,
            finished_at: None,
            applied: false,
            global: None,
            conversations: Vec::new(),
        }
    }
}

pub struct PersonaBootstrapStore {
    path: PathBuf,
    data: RwLock<PersonaBootstrap>,
}

impl PersonaBootstrapStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let data = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersonaBootstrap>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            data: RwLock::new(data),
        }
    }

    fn persist(&self, data: &PersonaBootstrap) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(data).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn snapshot(&self) -> PersonaBootstrap {
        self.data
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    /// 原子地进入 running 状态；已有任务运行时返回 false。
    pub fn try_begin(&self, stage: &str) -> Result<bool, String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        if data.status == "running" {
            // 进程崩溃会留下 running 状态，超过 30 分钟视为失效，允许重新开始。
            let stale = data
                .started_at
                .map(|started| Utc::now().signed_duration_since(started).num_minutes() >= 30)
                .unwrap_or(true);
            if !stale {
                return Ok(false);
            }
        }
        *data = PersonaBootstrap {
            status: "running".to_string(),
            stage: stage.to_string(),
            started_at: Some(Utc::now()),
            ..PersonaBootstrap::default()
        };
        self.persist(&data)?;
        Ok(true)
    }

    /// 服务重启后，上一次进程遗留的 running 状态不会自动结束，这里把它恢复为可重试状态。
    pub fn reset_interrupted(&self) -> Result<(), String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        if data.status == "running" {
            data.status = "idle".to_string();
            data.stage = "上次生成未完成".to_string();
            data.error = Some("服务重启导致生成中断，可以重新开始".to_string());
            self.persist(&data)?;
        }
        Ok(())
    }

    pub fn set_stage(
        &self,
        stage: &str,
        sampled_conversations: u32,
        total_conversations: u32,
        sampled_messages: u32,
    ) -> Result<(), String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.stage = stage.to_string();
        data.sampled_conversations = sampled_conversations;
        data.total_conversations = total_conversations;
        data.sampled_messages = sampled_messages;
        self.persist(&data)
    }

    pub fn finish(
        &self,
        global: GlobalPersona,
        conversations: Vec<ConversationProfile>,
        applied: bool,
        sampled_messages: u32,
    ) -> Result<PersonaBootstrap, String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.status = "ready".to_string();
        data.stage = "人设草案已生成".to_string();
        data.finished_at = Some(Utc::now());
        data.error = None;
        data.applied = applied;
        data.global = Some(global);
        data.conversations = conversations;
        data.sampled_messages = sampled_messages;
        self.persist(&data)?;
        Ok(data.clone())
    }

    pub fn fail(&self, error: impl Into<String>) -> Result<(), String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.status = "failed".to_string();
        data.stage = "生成失败".to_string();
        data.finished_at = Some(Utc::now());
        data.error = Some(error.into());
        self.persist(&data)
    }

    pub fn mark_applied(&self) -> Result<(), String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.applied = true;
        self.persist(&data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_uninitialized_persona() {
        assert!(GlobalPersona::default().is_empty());
        assert!(
            !GlobalPersona {
                name: "Lawliet".to_string(),
                ..GlobalPersona::default()
            }
            .is_empty()
        );
    }

    #[test]
    fn bootstrap_store_tracks_lifecycle() {
        let path = std::env::temp_dir().join(format!(
            "lawliet-persona-bootstrap-{}-{}.json",
            std::process::id(),
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let store = PersonaBootstrapStore::open(&path);
        assert!(store.try_begin("准备").unwrap());
        assert!(!store.try_begin("重复").unwrap());
        store.set_stage("分析会话", 2, 5, 20).unwrap();
        let finished = store
            .finish(
                GlobalPersona {
                    name: "Lawliet".to_string(),
                    tone: "简洁".to_string(),
                    ..GlobalPersona::default()
                },
                vec![ConversationProfile {
                    conversation_id: "c1".to_string(),
                    relationship: "同事".to_string(),
                    ..ConversationProfile::default()
                }],
                true,
                20,
            )
            .unwrap();
        assert_eq!(finished.status, "ready");
        assert!(finished.applied);
        assert_eq!(finished.conversations.len(), 1);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn old_conversation_profile_json_still_deserializes() {
        let profile: ConversationProfile = serde_json::from_str(
            r#"{"conversation_id":"c1","relationship":"同事","tone":"","notes":""}"#,
        )
        .unwrap();
        assert_eq!(profile.conversation_id, "c1");
        assert!(profile.source.is_empty());
        assert_eq!(profile.message_count, 0);
    }
}

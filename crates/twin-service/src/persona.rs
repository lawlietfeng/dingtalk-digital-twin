use std::collections::HashMap;
#[cfg(test)]
use std::path::Path;
use std::sync::RwLock;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::storage::JsonStore;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LearningChoice {
    Default,
    Excluded,
    StyleSample,
}

pub type LearningSources = HashMap<String, Vec<String>>;

fn default_bootstrap_conversation_limit() -> u32 {
    20
}

fn default_bootstrap_message_limit() -> u32 {
    30
}

/// 全局人设初始化任务的可配置范围。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonaBootstrapConfig {
    #[serde(default = "default_bootstrap_conversation_limit")]
    pub conversation_limit: u32,
    #[serde(default = "default_bootstrap_message_limit")]
    pub message_limit: u32,
    #[serde(default)]
    pub personal_preferences: String,
}

impl Default for PersonaBootstrapConfig {
    fn default() -> Self {
        Self {
            conversation_limit: default_bootstrap_conversation_limit(),
            message_limit: default_bootstrap_message_limit(),
            personal_preferences: String::new(),
        }
    }
}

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
    pub style_rules: Vec<String>,
    #[serde(default)]
    pub avoid_phrases: Vec<String>,
    /// 用户明确填写的个人偏好，优先级高于历史学习结果。
    #[serde(default)]
    pub personal_preferences: String,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub learning_sources: Option<LearningSources>,
    #[serde(default)]
    pub manually_saved: bool,
}

impl GlobalPersona {
    /// 首次启动判断：所有可编辑字段都为空时视为未初始化。
    pub fn is_empty(&self) -> bool {
        self.name.trim().is_empty()
            && self.tone.trim().is_empty()
            && self.principles.trim().is_empty()
            && self.boundaries.trim().is_empty()
            && self.signature.trim().is_empty()
            && self.style_rules.is_empty()
            && self.avoid_phrases.is_empty()
            && self.personal_preferences.trim().is_empty()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ConversationProfile {
    #[serde(default)]
    pub conversation_id: String,
    /// 会话显示名称；旧数据为空时由前端回退为“未命名联系人”。
    #[serde(default)]
    pub conversation_name: String,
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
    #[serde(default)]
    pub learning_message_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub learning_review_required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonaVersionSummary {
    pub version_id: String,
    pub label: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StyleSample {
    pub sample_id: String,
    pub conversation_id: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersonaVersion {
    version_id: String,
    label: String,
    created_at: DateTime<Utc>,
    global: GlobalPersona,
    conversations: HashMap<String, ConversationProfile>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PersonaFile {
    #[serde(default)]
    global: GlobalPersona,
    #[serde(default)]
    conversations: HashMap<String, ConversationProfile>,
    #[serde(default)]
    learning: HashMap<String, HashMap<String, LearningChoice>>,
    #[serde(default)]
    style_samples: HashMap<String, Vec<(String, String)>>,
    #[serde(default)]
    versions: Vec<PersonaVersion>,
}

pub struct PersonaStore {
    store: JsonStore,
    data: RwLock<PersonaFile>,
}

impl PersonaStore {
    pub fn from_store(store: JsonStore) -> Self {
        let data = store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice::<PersonaFile>(&raw).ok())
            .unwrap_or_default();
        Self {
            store,
            data: RwLock::new(data),
        }
    }

    fn persist(&self, data: &PersonaFile) -> Result<(), String> {
        let payload = serde_json::to_vec_pretty(data).map_err(|error| error.to_string())?;
        self.store
            .write(&payload)
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn global(&self) -> GlobalPersona {
        self.data
            .read()
            .map(|value| value.global.clone())
            .unwrap_or_default()
    }

    pub fn learning_choices(&self, conversation_id: &str) -> HashMap<String, LearningChoice> {
        self.data
            .read()
            .ok()
            .and_then(|data| data.learning.get(conversation_id).cloned())
            .unwrap_or_default()
    }

    pub fn set_learning_choice(
        &self,
        conversation_id: &str,
        message_ids: &[String],
        choice: LearningChoice,
        samples: Vec<(String, String)>,
    ) -> Result<(), String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        let choices = next.learning.entry(conversation_id.to_owned()).or_default();
        for id in message_ids {
            if choice == LearningChoice::Default {
                choices.remove(id);
            } else {
                choices.insert(id.clone(), choice);
            }
        }
        if choices.is_empty() {
            next.learning.remove(conversation_id);
        }
        let saved_samples = next
            .style_samples
            .entry(conversation_id.to_owned())
            .or_default();
        saved_samples.retain(|(id, _)| !message_ids.contains(id));
        saved_samples.extend(samples);
        if saved_samples.is_empty() {
            next.style_samples.remove(conversation_id);
        }
        self.persist(&next)?;
        *data = next;
        Ok(())
    }

    pub fn style_samples(&self, conversation_id: &str) -> Vec<(String, String)> {
        self.data
            .read()
            .ok()
            .and_then(|data| data.style_samples.get(conversation_id).cloned())
            .unwrap_or_default()
    }

    pub fn style_sample_count(&self) -> u32 {
        self.data
            .read()
            .map(|data| data.style_samples.values().map(Vec::len).sum::<usize>() as u32)
            .unwrap_or(0)
    }

    pub fn fallback_style_samples(
        &self,
        exclude_conversation: &str,
        limit: usize,
    ) -> Vec<(String, String)> {
        self.data
            .read()
            .map(|data| {
                let mut samples: Vec<(String, String)> = data
                    .style_samples
                    .iter()
                    .filter(|(conversation_id, _)| conversation_id.as_str() != exclude_conversation)
                    .flat_map(|(_, samples)| samples.iter().cloned())
                    .collect();
                samples.reverse();
                samples.truncate(limit);
                samples
            })
            .unwrap_or_default()
    }

    pub fn global_needs_review(&self, global: &GlobalPersona, bootstrap: &GlobalPersona) -> bool {
        if global.manually_saved {
            return false;
        }
        if let Some(sources) = &global.learning_sources {
            return self.sources_excluded(sources);
        }
        !global.is_empty()
            && global.name == bootstrap.name
            && global.tone == bootstrap.tone
            && global.principles == bootstrap.principles
            && global.boundaries == bootstrap.boundaries
            && global.signature == bootstrap.signature
            && global.personal_preferences == bootstrap.personal_preferences
            && self.has_exclusions()
    }

    pub fn sources_excluded(&self, sources: &LearningSources) -> bool {
        let Ok(data) = self.data.read() else {
            return true;
        };
        sources.iter().any(|(conversation, ids)| {
            data.learning.get(conversation).is_some_and(|choices| {
                ids.iter()
                    .any(|id| choices.get(id) == Some(&LearningChoice::Excluded))
            })
        })
    }

    pub fn has_exclusions(&self) -> bool {
        self.data
            .read()
            .map(|data| {
                data.learning.values().any(|choices| {
                    choices
                        .values()
                        .any(|choice| *choice == LearningChoice::Excluded)
                })
            })
            .unwrap_or(true)
    }

    pub fn set_global(&self, mut persona: GlobalPersona) -> Result<GlobalPersona, String> {
        persona.updated_at = Some(Utc::now());
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        push_version(&mut next, "保存全局人设");
        next.global = persona.clone();
        self.persist(&next)?;
        *data = next;
        Ok(persona)
    }

    pub fn conversation(&self, conversation_id: &str) -> Option<ConversationProfile> {
        let data = self.data.read().ok()?;
        let mut profile = data.conversations.get(conversation_id)?.clone();
        profile.learning_review_required = profile_needs_review(&data, &profile);
        Some(profile)
    }

    pub fn set_conversation(
        &self,
        conversation_id: &str,
        mut profile: ConversationProfile,
    ) -> Result<ConversationProfile, String> {
        profile.conversation_id = conversation_id.to_string();
        profile.updated_at = Some(Utc::now());
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        if profile_needs_review(&data, &profile) {
            return Err("画像存在已排除或无法追溯的样本，请重新生成".to_string());
        }
        profile.learning_review_required = false;
        let mut next = data.clone();
        push_version(&mut next, "保存会话画像");
        next.conversations
            .insert(conversation_id.to_string(), profile.clone());
        self.persist(&next)?;
        *data = next;
        Ok(profile)
    }

    pub fn all_style_samples(&self) -> Vec<StyleSample> {
        self.data
            .read()
            .map(|data| {
                let mut samples: Vec<StyleSample> = data
                    .style_samples
                    .iter()
                    .flat_map(|(conversation_id, items)| {
                        items.iter().map(|(sample_id, text)| StyleSample {
                            sample_id: sample_id.clone(),
                            conversation_id: conversation_id.clone(),
                            text: text.clone(),
                        })
                    })
                    .collect();
                samples.sort_by(|left, right| left.sample_id.cmp(&right.sample_id));
                samples
            })
            .unwrap_or_default()
    }

    pub fn remove_style_sample(&self, sample_id: &str) -> Result<bool, String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        let mut removed = false;
        next.style_samples.retain(|_, samples| {
            let before = samples.len();
            samples.retain(|(id, _)| id != sample_id);
            removed |= samples.len() != before;
            !samples.is_empty()
        });
        if !removed {
            return Ok(false);
        }
        self.persist(&next)?;
        *data = next;
        Ok(true)
    }

    pub fn versions(&self) -> Vec<PersonaVersionSummary> {
        self.data
            .read()
            .map(|data| {
                data.versions
                    .iter()
                    .map(|version| PersonaVersionSummary {
                        version_id: version.version_id.clone(),
                        label: version.label.clone(),
                        created_at: version.created_at,
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn restore_version(&self, version_id: &str) -> Result<GlobalPersona, String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let version = data
            .versions
            .iter()
            .find(|version| version.version_id == version_id)
            .cloned()
            .ok_or_else(|| "版本不存在".to_string())?;
        let mut next = data.clone();
        push_version(&mut next, "回滚前快照");
        next.global = version.global.clone();
        next.conversations = version.conversations;
        self.persist(&next)?;
        *data = next;
        Ok(version.global)
    }

    pub fn conversations(&self) -> Vec<ConversationProfile> {
        self.data
            .read()
            .map(|data| {
                data.conversations
                    .values()
                    .cloned()
                    .map(|mut profile| {
                        profile.learning_review_required = profile_needs_review(&data, &profile);
                        profile
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
}

fn push_version(data: &mut PersonaFile, label: &str) {
    let version = PersonaVersion {
        version_id: uuid::Uuid::new_v4().to_string(),
        label: label.to_string(),
        created_at: Utc::now(),
        global: data.global.clone(),
        conversations: data.conversations.clone(),
    };
    data.versions.insert(0, version);
    data.versions.truncate(20);
}

fn profile_needs_review(data: &PersonaFile, profile: &ConversationProfile) -> bool {
    profile.source == "ai"
        && data
            .learning
            .get(&profile.conversation_id)
            .is_some_and(|choices| {
                choices.iter().any(|(id, choice)| {
                    *choice == LearningChoice::Excluded
                        && profile
                            .learning_message_ids
                            .as_ref()
                            .is_none_or(|ids| ids.contains(id))
                })
            })
}

pub fn chat_message_id(message: &Value) -> Option<&str> {
    ["messageId", "message_id", "openMessageId"]
        .into_iter()
        .filter_map(|key| message.get(key).and_then(Value::as_str))
        .find(|id| !id.is_empty())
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
    #[serde(default = "default_bootstrap_conversation_limit")]
    pub conversation_limit: u32,
    #[serde(default = "default_bootstrap_message_limit")]
    pub message_limit: u32,
    #[serde(default)]
    pub personal_preferences: String,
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
            conversation_limit: default_bootstrap_conversation_limit(),
            message_limit: default_bootstrap_message_limit(),
            personal_preferences: String::new(),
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

impl PersonaBootstrap {
    pub fn config(&self) -> PersonaBootstrapConfig {
        PersonaBootstrapConfig {
            conversation_limit: self.conversation_limit,
            message_limit: self.message_limit,
            personal_preferences: self.personal_preferences.clone(),
        }
    }
}

pub struct PersonaBootstrapStore {
    store: JsonStore,
    data: RwLock<PersonaBootstrap>,
}

impl PersonaBootstrapStore {
    #[cfg(test)]
    pub fn open(path: impl AsRef<Path>) -> Self {
        Self::from_store(JsonStore::file(path))
    }

    pub fn from_store(store: JsonStore) -> Self {
        let data = store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice::<PersonaBootstrap>(&raw).ok())
            .unwrap_or_default();
        Self {
            store,
            data: RwLock::new(data),
        }
    }

    fn persist(&self, data: &PersonaBootstrap) -> Result<(), String> {
        let payload = serde_json::to_vec_pretty(data).map_err(|error| error.to_string())?;
        self.store
            .write(&payload)
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn snapshot(&self) -> PersonaBootstrap {
        self.data
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    /// 原子地进入 running 状态；已有任务运行时返回 false。
    pub fn try_begin(&self, stage: &str, config: PersonaBootstrapConfig) -> Result<bool, String> {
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
            conversation_limit: config.conversation_limit.max(1),
            message_limit: config.message_limit.max(1),
            personal_preferences: config.personal_preferences.trim().to_string(),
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
        assert!(
            store
                .try_begin(
                    "准备",
                    PersonaBootstrapConfig {
                        conversation_limit: 12,
                        message_limit: 45,
                        personal_preferences: "先给结论".to_string(),
                    },
                )
                .unwrap()
        );
        let running = store.snapshot();
        assert_eq!(running.conversation_limit, 12);
        assert_eq!(running.message_limit, 45);
        assert_eq!(running.personal_preferences, "先给结论");
        assert!(
            !store
                .try_begin("重复", PersonaBootstrapConfig::default())
                .unwrap()
        );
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
    fn versions_and_style_samples_survive_store_reload() {
        let path = std::env::temp_dir().join(format!(
            "lawliet-persona-store-{}-{}.json",
            std::process::id(),
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let store = PersonaStore::from_store(JsonStore::file(&path));
        store
            .set_global(GlobalPersona {
                name: "Lawliet".to_string(),
                tone: "短句".to_string(),
                ..GlobalPersona::default()
            })
            .unwrap();
        store
            .set_global(GlobalPersona {
                name: "Lawliet".to_string(),
                tone: "长句".to_string(),
                ..GlobalPersona::default()
            })
            .unwrap();
        let versions = store.versions();
        assert_eq!(versions.len(), 2);
        let restored = store.restore_version(&versions[0].version_id).unwrap();
        assert_eq!(restored.tone, "短句");

        store
            .set_learning_choice(
                "c1",
                &["s1".to_string()],
                LearningChoice::StyleSample,
                vec![("s1".to_string(), "行，记着点。".to_string())],
            )
            .unwrap();
        let samples = store.all_style_samples();
        assert_eq!(samples.len(), 1);
        assert_eq!(samples[0].conversation_id, "c1");
        assert_eq!(samples[0].text, "行，记着点。");
        assert!(store.remove_style_sample("s1").unwrap());
        assert_eq!(store.style_sample_count(), 0);

        let reloaded = PersonaStore::from_store(JsonStore::file(&path));
        assert_eq!(reloaded.style_sample_count(), 0);
        assert!(!reloaded.versions().is_empty());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn old_conversation_profile_json_still_deserializes() {
        let profile: ConversationProfile = serde_json::from_str(
            r#"{"conversation_id":"c1","relationship":"同事","tone":"","notes":""}"#,
        )
        .unwrap();
        assert_eq!(profile.conversation_id, "c1");
        assert!(profile.conversation_name.is_empty());
        assert!(profile.source.is_empty());
        assert_eq!(profile.message_count, 0);
    }
}

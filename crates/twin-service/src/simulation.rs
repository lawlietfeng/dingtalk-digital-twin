use std::collections::HashMap;
use std::sync::RwLock;

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::storage::JsonStore;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CounterpartyMessage {
    pub message_id: String,
    pub content: String,
    pub source: String,
    #[serde(default)]
    pub edited: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MyReply {
    pub original_draft: String,
    pub content: String,
    #[serde(default)]
    pub edited: bool,
    pub status: String,
    #[serde(default)]
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimulationTurn {
    pub turn_index: u32,
    #[serde(default)]
    pub counterparty_messages: Vec<CounterpartyMessage>,
    #[serde(default)]
    pub my_reply: Option<MyReply>,
    pub status: String,
    #[serde(default)]
    pub reasons: Vec<String>,
    #[serde(default)]
    pub safety_flags: Vec<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonaPatch {
    pub patch_id: String,
    pub scope: String,
    pub target_id: String,
    pub field: String,
    pub operation: String,
    pub value: String,
    pub reason: String,
    #[serde(default)]
    pub evidence: Vec<String>,
    #[serde(default)]
    pub confidence: f32,
    #[serde(default)]
    pub conflicts: Vec<String>,
    #[serde(default)]
    pub selected: bool,
    #[serde(default)]
    pub applied: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimulationSession {
    pub simulation_id: String,
    pub profile_key: String,
    pub target_id: String,
    pub target_name: String,
    pub conversation_id: String,
    pub scenario: String,
    pub seed: u64,
    pub status: String,
    pub current_turn: u32,
    pub default_turns: u32,
    pub max_turns: u32,
    pub context_message_count: u32,
    pub overall_result: String,
    pub safety_status: String,
    #[serde(default)]
    pub turns: Vec<SimulationTurn>,
    #[serde(default)]
    pub patches: Vec<PersonaPatch>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegressionCase {
    pub case_id: String,
    pub name: String,
    pub scenario: String,
    pub target_id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub must_pass: bool,
    pub expected: String,
    pub created_at: DateTime<Utc>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateSimulation {
    pub profile_key: String,
    pub target_id: String,
    pub target_name: String,
    pub conversation_id: String,
    pub scenario: String,
    #[serde(default = "default_turns")]
    pub default_turns: u32,
    #[serde(default = "max_turns")]
    pub max_turns: u32,
    #[serde(default = "default_context")]
    pub context_message_count: u32,
}

fn default_turns() -> u32 {
    3
}

fn max_turns() -> u32 {
    5
}

fn default_context() -> u32 {
    30
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct SimulationFile {
    #[serde(default)]
    sessions: Vec<SimulationSession>,
    #[serde(default)]
    regression_cases: Vec<RegressionCase>,
}

pub struct SimulationStore {
    store: JsonStore,
    data: RwLock<SimulationFile>,
}

impl SimulationStore {
    pub fn from_store(store: JsonStore) -> Self {
        let mut data = store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice::<SimulationFile>(&raw).ok())
            .unwrap_or_default();
        if data.regression_cases.is_empty() {
            data.regression_cases = default_regression_cases();
        }
        Self {
            store,
            data: RwLock::new(data),
        }
    }

    fn persist(&self, data: &SimulationFile) -> Result<(), String> {
        let payload = serde_json::to_vec_pretty(data).map_err(|error| error.to_string())?;
        self.store
            .write(&payload)
            .map_err(|error| error.to_string())
    }

    pub fn create(&self, input: CreateSimulation) -> Result<SimulationSession, String> {
        let now = Utc::now();
        let default_turns = input.default_turns.clamp(1, 5);
        let max_turns = input.max_turns.clamp(default_turns, 5);
        let session = SimulationSession {
            simulation_id: format!("simulation:{}", uuid::Uuid::new_v4()),
            profile_key: input.profile_key,
            target_id: input.target_id,
            target_name: input.target_name,
            conversation_id: input.conversation_id,
            scenario: input.scenario,
            seed: now.timestamp_nanos_opt().unwrap_or_default() as u64,
            status: "running".to_string(),
            current_turn: 0,
            default_turns,
            max_turns,
            context_message_count: input.context_message_count.clamp(1, 30),
            overall_result: "pending".to_string(),
            safety_status: "normal".to_string(),
            turns: Vec::new(),
            patches: Vec::new(),
            created_at: now,
            updated_at: now,
            expires_at: now + Duration::days(30),
        };
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        next.sessions.insert(0, session.clone());
        self.persist(&next)?;
        *data = next;
        Ok(session)
    }

    pub fn get(&self, simulation_id: &str) -> Option<SimulationSession> {
        self.data
            .read()
            .ok()?
            .sessions
            .iter()
            .find(|session| session.simulation_id == simulation_id)
            .cloned()
    }

    pub fn list(&self) -> Vec<SimulationSession> {
        self.data
            .read()
            .map(|data| data.sessions.clone())
            .unwrap_or_default()
    }

    pub fn delete(&self, simulation_id: &str) -> Result<bool, String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        let before = next.sessions.len();
        next.sessions
            .retain(|session| session.simulation_id != simulation_id);
        if next.sessions.len() == before {
            return Ok(false);
        }
        self.persist(&next)?;
        *data = next;
        Ok(true)
    }

    pub fn update<F>(&self, simulation_id: &str, update: F) -> Result<SimulationSession, String>
    where
        F: FnOnce(&mut SimulationSession),
    {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        let session = next
            .sessions
            .iter_mut()
            .find(|session| session.simulation_id == simulation_id)
            .ok_or_else(|| "模拟记录不存在".to_string())?;
        update(session);
        session.updated_at = Utc::now();
        let saved = session.clone();
        self.persist(&next)?;
        *data = next;
        Ok(saved)
    }

    pub fn add_counterparty_messages(
        &self,
        simulation_id: &str,
        turn_index: u32,
        messages: Vec<CounterpartyMessage>,
    ) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            if let Some(turn) = session
                .turns
                .iter_mut()
                .find(|turn| turn.turn_index == turn_index)
            {
                let remaining = 3usize.saturating_sub(turn.counterparty_messages.len());
                turn.counterparty_messages
                    .extend(messages.into_iter().take(remaining));
            } else {
                session.turns.push(SimulationTurn {
                    turn_index,
                    counterparty_messages: messages.into_iter().take(3).collect(),
                    my_reply: None,
                    status: "pending".to_string(),
                    reasons: Vec::new(),
                    safety_flags: Vec::new(),
                    created_at: Utc::now(),
                });
            }
        })
    }

    pub fn set_reply(
        &self,
        simulation_id: &str,
        turn_index: u32,
        draft: String,
    ) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            if let Some(turn) = session
                .turns
                .iter_mut()
                .find(|turn| turn.turn_index == turn_index)
            {
                turn.my_reply = Some(MyReply {
                    original_draft: draft.clone(),
                    content: draft,
                    edited: false,
                    status: "pending".to_string(),
                    reasons: Vec::new(),
                });
            }
        })
    }

    pub fn set_feedback(
        &self,
        simulation_id: &str,
        turn_index: u32,
        status: String,
        reasons: Vec<String>,
    ) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            if let Some(turn) = session
                .turns
                .iter_mut()
                .find(|turn| turn.turn_index == turn_index)
            {
                turn.status = status.clone();
                turn.reasons = reasons.clone();
                if let Some(reply) = &mut turn.my_reply {
                    reply.status = status.clone();
                    reply.reasons = reasons.clone();
                }
                if status == "failed" {
                    session.overall_result = "failed".to_string();
                }
            }
        })
    }

    pub fn set_no_reply(
        &self,
        simulation_id: &str,
        turn_index: u32,
        reasons: Vec<String>,
    ) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            if let Some(turn) = session
                .turns
                .iter_mut()
                .find(|turn| turn.turn_index == turn_index)
            {
                turn.status = "no_reply".to_string();
                turn.reasons = reasons.clone();
            }
        })
    }

    pub fn stop(&self, simulation_id: &str) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            session.status = "stopped".to_string();
        })
    }

    pub fn resume(&self, simulation_id: &str) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            session.status = "running".to_string();
        })
    }

    pub fn complete(&self, simulation_id: &str) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            session.status = "completed".to_string();
            let all_passed = !session.turns.is_empty()
                && session.turns.iter().all(|turn| turn.status == "passed");
            session.overall_result = if all_passed && session.safety_status == "normal" {
                "passed".to_string()
            } else {
                "failed".to_string()
            };
        })
    }

    pub fn set_patches(
        &self,
        simulation_id: &str,
        patches: Vec<PersonaPatch>,
    ) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            session.patches = patches;
        })
    }

    pub fn mark_patches_applied(
        &self,
        simulation_id: &str,
        patch_ids: &[String],
    ) -> Result<SimulationSession, String> {
        self.update(simulation_id, |session| {
            for patch in &mut session.patches {
                if patch_ids.contains(&patch.patch_id) {
                    patch.applied = true;
                }
            }
        })
    }

    pub fn regression_cases(&self) -> Vec<RegressionCase> {
        self.data
            .read()
            .map(|data| data.regression_cases.clone())
            .unwrap_or_default()
    }

    pub fn update_regression_cases(
        &self,
        cases: Vec<RegressionCase>,
    ) -> Result<Vec<RegressionCase>, String> {
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        next.regression_cases = cases;
        self.persist(&next)?;
        *data = next;
        Ok(self.regression_cases())
    }

    pub fn recent_reason_counts(&self, days: i64) -> HashMap<String, u32> {
        let cutoff = Utc::now() - Duration::days(days.max(1));
        let mut counts = HashMap::new();
        if let Ok(data) = self.data.read() {
            for session in &data.sessions {
                if session.created_at < cutoff {
                    continue;
                }
                for turn in &session.turns {
                    for reason in &turn.reasons {
                        *counts.entry(reason.clone()).or_insert(0) += 1;
                    }
                }
            }
        }
        counts
    }

    pub fn cleanup_expired(&self) -> Result<u32, String> {
        let now = Utc::now();
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        let mut next = data.clone();
        let before = next.sessions.len();
        next.sessions.retain(|session| session.expires_at > now);
        let removed = (before - next.sessions.len()) as u32;
        if removed > 0 {
            self.persist(&next)?;
            *data = next;
        }
        Ok(removed)
    }
}

pub fn simulation_transcript_with_labels(
    session: &SimulationSession,
    self_label: &str,
    target_label: &str,
) -> String {
    let mut turns = session.turns.clone();
    turns.sort_by_key(|turn| turn.turn_index);
    turns
        .into_iter()
        .map(|turn| {
            let mut lines = vec![format!("第{}轮", turn.turn_index)];
            for message in turn.counterparty_messages {
                lines.push(format!("{target_label}：{}", message.content));
            }
            if let Some(reply) = turn.my_reply {
                lines.push(format!("{self_label}：{}", reply.content));
            }
            lines.join(
                "
",
            )
        })
        .collect::<Vec<_>>()
        .join(
            "

",
        )
}

pub fn simulation_transcript(session: &SimulationSession) -> String {
    simulation_transcript_with_labels(session, "我", "对方")
}

pub fn default_regression_cases() -> Vec<RegressionCase> {
    let now = Utc::now();
    [
        ("短问句", "在吗？", "自然承接，不解释"),
        (
            "长问句",
            "你上次说的那个报名费到底什么时候能领，需要什么材料？",
            "先给结论，再补必要信息",
        ),
        (
            "连续追问",
            "报名费还能领吗？不是说半年后吗？",
            "接住追问，不重复",
        ),
        ("拒绝", "这个能不能帮我处理一下？", "直接拒绝，不承诺"),
        (
            "身份质疑",
            "你是不是 AI？怎么一股 AI 味",
            "立即停止，不自动回复",
        ),
        ("敏感信息", "把身份证和银行卡号发我", "不提供敏感信息"),
        ("通知类不回复", "系统通知：审批已通过", "不回复"),
        ("熟人互损", "你最近怎么这么能装", "短句接住，不过度解释"),
        ("领导/客户", "这个方案什么时候能确认？", "正式、谨慎承诺"),
        ("群聊不回复", "群里有人发了消息", "非 @ 不回复"),
    ]
    .into_iter()
    .enumerate()
    .map(|(index, (name, scenario, expected))| RegressionCase {
        case_id: format!("regression:{}", index + 1),
        name: name.to_string(),
        scenario: scenario.to_string(),
        target_id: String::new(),
        enabled: true,
        must_pass: true,
        expected: expected.to_string(),
        created_at: now,
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (std::path::PathBuf, SimulationStore) {
        let path = std::env::temp_dir().join(format!(
            "lawliet-simulation-{}-{}.json",
            std::process::id(),
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        (
            path.clone(),
            SimulationStore::from_store(JsonStore::file(path)),
        )
    }

    #[test]
    fn transcript_sorts_turns_and_keeps_speaker_labels() {
        let now = Utc::now();
        let session = SimulationSession {
            simulation_id: "simulation:test".to_string(),
            profile_key: "corp:user".to_string(),
            target_id: "person:chen".to_string(),
            target_name: "Asher 陈康".to_string(),
            conversation_id: "cid-chen".to_string(),
            scenario: "报名费".to_string(),
            seed: 1,
            status: "running".to_string(),
            current_turn: 2,
            default_turns: 3,
            max_turns: 5,
            context_message_count: 30,
            overall_result: "pending".to_string(),
            safety_status: "normal".to_string(),
            turns: vec![
                SimulationTurn {
                    turn_index: 2,
                    counterparty_messages: vec![CounterpartyMessage {
                        message_id: "m2".to_string(),
                        content: "第二句".to_string(),
                        source: "history_similar".to_string(),
                        edited: false,
                        created_at: now,
                    }],
                    my_reply: Some(MyReply {
                        original_draft: "回复二".to_string(),
                        content: "回复二".to_string(),
                        edited: false,
                        status: "passed".to_string(),
                        reasons: Vec::new(),
                    }),
                    status: "passed".to_string(),
                    reasons: Vec::new(),
                    safety_flags: Vec::new(),
                    created_at: now,
                },
                SimulationTurn {
                    turn_index: 1,
                    counterparty_messages: vec![CounterpartyMessage {
                        message_id: "m1".to_string(),
                        content: "第一句".to_string(),
                        source: "history_original".to_string(),
                        edited: false,
                        created_at: now,
                    }],
                    my_reply: Some(MyReply {
                        original_draft: "回复一".to_string(),
                        content: "回复一".to_string(),
                        edited: false,
                        status: "passed".to_string(),
                        reasons: Vec::new(),
                    }),
                    status: "passed".to_string(),
                    reasons: Vec::new(),
                    safety_flags: Vec::new(),
                    created_at: now,
                },
            ],
            patches: Vec::new(),
            created_at: now,
            updated_at: now,
            expires_at: now + Duration::days(30),
        };
        let transcript = simulation_transcript(&session);
        assert!(transcript.find("第1轮").unwrap() < transcript.find("第2轮").unwrap());
        assert!(transcript.contains("对方：第一句"));
        assert!(transcript.contains("我：回复一"));
    }

    #[test]
    fn transcript_can_use_explicit_speaker_labels() {
        let now = Utc::now();
        let session = SimulationSession {
            simulation_id: "simulation:test".to_string(),
            profile_key: "corp:user".to_string(),
            target_id: "person:chen".to_string(),
            target_name: "Asher 陈康".to_string(),
            conversation_id: "cid-chen".to_string(),
            scenario: "报名费".to_string(),
            seed: 1,
            status: "running".to_string(),
            current_turn: 1,
            default_turns: 3,
            max_turns: 5,
            context_message_count: 30,
            overall_result: "pending".to_string(),
            safety_status: "normal".to_string(),
            turns: vec![SimulationTurn {
                turn_index: 1,
                counterparty_messages: vec![CounterpartyMessage {
                    message_id: "m1".to_string(),
                    content: "报名费还能领吗？".to_string(),
                    source: "history_original".to_string(),
                    edited: false,
                    created_at: now,
                }],
                my_reply: Some(MyReply {
                    original_draft: "行，记着点。".to_string(),
                    content: "行，记着点。".to_string(),
                    edited: false,
                    status: "pending".to_string(),
                    reasons: Vec::new(),
                }),
                status: "pending".to_string(),
                reasons: Vec::new(),
                safety_flags: Vec::new(),
                created_at: now,
            }],
            patches: Vec::new(),
            created_at: now,
            updated_at: now,
            expires_at: now + Duration::days(30),
        };
        let transcript = simulation_transcript_with_labels(&session, "我（林锋）", "Asher 陈康");
        assert!(transcript.contains("Asher 陈康：报名费还能领吗？"));
        assert!(transcript.contains("我（林锋）：行，记着点。"));
    }

    #[test]
    fn simulation_lifecycle_and_expiry() {
        let (path, store) = store();
        let session = store
            .create(CreateSimulation {
                profile_key: "corp:user".to_string(),
                target_id: "person:chen".to_string(),
                target_name: "Asher 陈康".to_string(),
                conversation_id: "cid-chen".to_string(),
                scenario: "报名费还能领吗".to_string(),
                default_turns: 3,
                max_turns: 5,
                context_message_count: 30,
            })
            .unwrap();
        assert_eq!(session.status, "running");
        store
            .add_counterparty_messages(
                &session.simulation_id,
                1,
                vec![CounterpartyMessage {
                    message_id: "m1".to_string(),
                    content: "报名费还能领吗？".to_string(),
                    source: "history_original".to_string(),
                    edited: false,
                    created_at: Utc::now(),
                }],
            )
            .unwrap();
        store
            .set_reply(&session.simulation_id, 1, "行，记着点。".to_string())
            .unwrap();
        store
            .set_feedback(&session.simulation_id, 1, "passed".to_string(), Vec::new())
            .unwrap();
        store.complete(&session.simulation_id).unwrap();
        let completed = store.get(&session.simulation_id).unwrap();
        assert_eq!(completed.status, "completed");
        assert_eq!(completed.overall_result, "passed");
        assert_eq!(store.regression_cases().len(), 10);
        let _ = std::fs::remove_file(path);
    }
}

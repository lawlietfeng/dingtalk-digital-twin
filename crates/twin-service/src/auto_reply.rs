use std::collections::{HashMap, HashSet};
use std::sync::RwLock;
use std::time::{Duration, Instant};

use chrono::{DateTime, Datelike, Local, Timelike, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex as AsyncMutex;

use crate::storage::JsonStore;

pub const MIN_STYLE_SAMPLES: u32 = 20;
pub const MIN_SIMULATION_TESTS: u32 = 10;

fn default_true() -> bool {
    true
}

fn default_group_enabled() -> bool {
    false
}

fn default_scope() -> String {
    "whitelist".to_string()
}

fn default_wait_seconds() -> u64 {
    60
}

fn default_max_wait_seconds() -> u64 {
    600
}

fn default_language() -> String {
    "zh-CN".to_string()
}

fn default_stop_policy_version() -> u32 {
    1
}

fn default_days() -> String {
    "all".to_string()
}

fn default_start() -> String {
    "00:00".to_string()
}

fn default_end() -> String {
    "23:59".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TimeWindow {
    #[serde(default = "default_days")]
    pub days: String,
    #[serde(default = "default_start")]
    pub start: String,
    #[serde(default = "default_end")]
    pub end: String,
}

impl Default for TimeWindow {
    fn default() -> Self {
        Self {
            days: default_days(),
            start: default_start(),
            end: default_end(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct CalibrationStatus {
    #[serde(default)]
    pub simulation_tests_passed: u32,
    #[serde(default)]
    pub shared_style_samples: u32,
    #[serde(default)]
    pub last_tested_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SharedAutoReplyPolicy {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_group_enabled")]
    pub group_enabled: bool,
    #[serde(default = "default_scope")]
    pub scope: String,
    #[serde(default = "default_wait_seconds")]
    pub global_wait_seconds: u64,
    #[serde(default = "default_max_wait_seconds")]
    pub global_max_wait_seconds: u64,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_true")]
    pub active_all_day: bool,
    #[serde(default)]
    pub active_windows: Vec<TimeWindow>,
    #[serde(default)]
    pub calibration: CalibrationStatus,
    #[serde(default = "default_stop_policy_version")]
    pub stop_policy_version: u32,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

impl Default for SharedAutoReplyPolicy {
    fn default() -> Self {
        Self {
            enabled: false,
            group_enabled: false,
            scope: default_scope(),
            global_wait_seconds: default_wait_seconds(),
            global_max_wait_seconds: default_max_wait_seconds(),
            language: default_language(),
            active_all_day: true,
            active_windows: Vec::new(),
            calibration: CalibrationStatus::default(),
            stop_policy_version: default_stop_policy_version(),
            updated_at: None,
        }
    }
}

impl SharedAutoReplyPolicy {
    pub fn normalize(mut self) -> Result<Self, String> {
        self.scope = "whitelist".to_string();
        self.language = "zh-CN".to_string();
        self.global_wait_seconds = self.global_wait_seconds.max(1);
        self.global_max_wait_seconds = self.global_max_wait_seconds.max(self.global_wait_seconds);
        if self.active_windows.is_empty() {
            self.active_all_day = true;
        }
        for window in &self.active_windows {
            validate_window(window)?;
        }
        self.updated_at = Some(Utc::now());
        Ok(self)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct TargetOverride {
    #[serde(default)]
    pub wait_seconds: Option<u64>,
    #[serde(default)]
    pub max_wait_seconds: Option<u64>,
    #[serde(default)]
    pub mention_back: bool,
    #[serde(default)]
    pub active_windows: Vec<TimeWindow>,
}

impl TargetOverride {
    pub fn normalize(mut self) -> Result<Self, String> {
        if let Some(wait) = self.wait_seconds {
            self.wait_seconds = Some(wait.max(1));
        }
        if let Some(max) = self.max_wait_seconds {
            self.max_wait_seconds = Some(max.max(1));
        }
        if let (Some(wait), Some(max)) = (self.wait_seconds, self.max_wait_seconds)
            && max < wait
        {
            return Err("最大等待时间不能小于回复等待时间".to_string());
        }
        for window in &self.active_windows {
            validate_window(window)?;
        }
        Ok(self)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutoReplyTargetRequest {
    pub target_id: String,
    #[serde(default)]
    pub is_group: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct ProfileAutoReplyConfig {
    #[serde(default)]
    pub direct_whitelist: Vec<String>,
    #[serde(default)]
    pub group_whitelist: Vec<String>,
    #[serde(default)]
    pub people: HashMap<String, TargetOverride>,
    #[serde(default)]
    pub groups: HashMap<String, TargetOverride>,
    #[serde(default)]
    pub paused_conversations: Vec<String>,
}

impl ProfileAutoReplyConfig {
    pub fn normalize(mut self) -> Result<Self, String> {
        self.direct_whitelist = unique_non_empty(self.direct_whitelist);
        self.group_whitelist = unique_non_empty(self.group_whitelist);
        self.paused_conversations = unique_non_empty(self.paused_conversations);
        self.people = self
            .people
            .into_iter()
            .filter(|(key, _)| !key.trim().is_empty())
            .map(|(key, value)| value.normalize().map(|value| (key, value)))
            .collect::<Result<_, _>>()?;
        self.groups = self
            .groups
            .into_iter()
            .filter(|(key, _)| !key.trim().is_empty())
            .map(|(key, value)| value.normalize().map(|value| (key, value)))
            .collect::<Result<_, _>>()?;
        Ok(self)
    }

    pub fn has_whitelist(&self) -> bool {
        !self.direct_whitelist.is_empty() || !self.group_whitelist.is_empty()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AutoReplyPolicyView {
    pub shared: SharedAutoReplyPolicy,
    pub profile: ProfileAutoReplyConfig,
    pub available_style_samples: u32,
    pub ready_to_enable: bool,
    pub readiness_reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AutoReplyDecision {
    pub allowed: bool,
    pub reason: String,
    pub wait_seconds: u64,
    pub max_wait_seconds: u64,
    pub mention_back: bool,
}

impl AutoReplyDecision {
    fn held(reason: impl Into<String>) -> Self {
        Self {
            allowed: false,
            reason: reason.into(),
            wait_seconds: 0,
            max_wait_seconds: 0,
            mention_back: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplyAttempt {
    pub reply_attempt_id: String,
    pub profile_key: String,
    pub task_id: Option<String>,
    pub conversation_id: String,
    pub target_id: String,
    pub is_group: bool,
    pub trigger_message_ids: Vec<String>,
    pub draft: String,
    pub sent_content: Option<String>,
    #[serde(default)]
    pub edit_ratio: f32,
    pub language: String,
    pub auto_sent: bool,
    pub policy_result: String,
    pub stop_reason: Option<String>,
    pub style_sample_ids: Vec<String>,
    pub relationship_context: String,
    pub model: String,
    pub wait_seconds: u64,
    pub max_wait_seconds: u64,
    pub sent_at: Option<DateTime<Utc>>,
    pub readback_status: String,
    pub error: Option<String>,
    pub created_at: DateTime<Utc>,
}

impl ReplyAttempt {
    pub fn new(
        profile_key: impl Into<String>,
        task_id: Option<String>,
        conversation_id: impl Into<String>,
        target_id: impl Into<String>,
        is_group: bool,
    ) -> Self {
        Self {
            reply_attempt_id: uuid::Uuid::new_v4().to_string(),
            profile_key: profile_key.into(),
            task_id,
            conversation_id: conversation_id.into(),
            target_id: target_id.into(),
            is_group,
            trigger_message_ids: Vec::new(),
            draft: String::new(),
            sent_content: None,
            edit_ratio: 0.0,
            language: default_language(),
            auto_sent: false,
            policy_result: "pending".to_string(),
            stop_reason: None,
            style_sample_ids: Vec::new(),
            relationship_context: "global".to_string(),
            model: String::new(),
            wait_seconds: 0,
            max_wait_seconds: 0,
            sent_at: None,
            readback_status: "not_sent".to_string(),
            error: None,
            created_at: Utc::now(),
        }
    }
}

pub struct AutoReplyEvaluation<'a> {
    pub target_id: &'a str,
    pub conversation_id: &'a str,
    pub is_group: bool,
    pub is_mention: bool,
    pub is_system_or_robot: bool,
    pub content: &'a str,
    pub now: DateTime<Local>,
}

pub struct AutoReplyStore {
    shared_store: JsonStore,
    profile_store: JsonStore,
    attempts_store: JsonStore,
    shared: RwLock<SharedAutoReplyPolicy>,
    profile: RwLock<ProfileAutoReplyConfig>,
    attempts: RwLock<Vec<ReplyAttempt>>,
}

impl AutoReplyStore {
    pub fn from_stores(
        shared_store: JsonStore,
        profile_store: JsonStore,
        attempts_store: JsonStore,
    ) -> Self {
        let shared = shared_store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice::<SharedAutoReplyPolicy>(&raw).ok())
            .unwrap_or_default();
        let profile = profile_store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice::<ProfileAutoReplyConfig>(&raw).ok())
            .unwrap_or_default();
        let attempts = attempts_store
            .read()
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_slice::<Vec<ReplyAttempt>>(&raw).ok())
            .unwrap_or_default();
        Self {
            shared_store,
            profile_store,
            attempts_store,
            shared: RwLock::new(shared),
            profile: RwLock::new(profile),
            attempts: RwLock::new(attempts),
        }
    }

    pub fn shared(&self) -> SharedAutoReplyPolicy {
        self.shared
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    pub fn profile(&self) -> ProfileAutoReplyConfig {
        self.profile
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    pub fn view(&self, available_style_samples: u32) -> AutoReplyPolicyView {
        let shared = self.shared();
        let profile = self.profile();
        let available_style_samples =
            available_style_samples.max(shared.calibration.shared_style_samples);
        let reasons = readiness_reasons(&shared, &profile, available_style_samples);
        AutoReplyPolicyView {
            shared,
            profile,
            available_style_samples,
            ready_to_enable: reasons.is_empty(),
            readiness_reasons: reasons,
        }
    }

    pub fn update_shared(
        &self,
        policy: SharedAutoReplyPolicy,
    ) -> Result<SharedAutoReplyPolicy, String> {
        let policy = policy.normalize()?;
        let payload = serde_json::to_vec_pretty(&policy).map_err(|error| error.to_string())?;
        self.shared_store
            .write(&payload)
            .map_err(|error| error.to_string())?;
        *self
            .shared
            .write()
            .map_err(|_| "auto reply shared lock poisoned".to_string())? = policy.clone();
        Ok(policy)
    }

    pub fn update_profile(
        &self,
        profile: ProfileAutoReplyConfig,
    ) -> Result<ProfileAutoReplyConfig, String> {
        let profile = profile.normalize()?;
        let payload = serde_json::to_vec_pretty(&profile).map_err(|error| error.to_string())?;
        self.profile_store
            .write(&payload)
            .map_err(|error| error.to_string())?;
        *self
            .profile
            .write()
            .map_err(|_| "auto reply profile lock poisoned".to_string())? = profile.clone();
        Ok(profile)
    }

    pub fn set_enabled(
        &self,
        enabled: bool,
        available_style_samples: u32,
    ) -> Result<SharedAutoReplyPolicy, String> {
        let mut policy = self.shared();
        if enabled {
            let available_style_samples =
                available_style_samples.max(policy.calibration.shared_style_samples);
            let reasons = readiness_reasons(&policy, &self.profile(), available_style_samples);
            if !reasons.is_empty() {
                return Err(reasons.join("；"));
            }
        }
        policy.enabled = enabled;
        if !enabled {
            policy.group_enabled = false;
        }
        self.update_shared(policy)
    }

    pub fn set_group_enabled(&self, enabled: bool) -> Result<SharedAutoReplyPolicy, String> {
        let mut policy = self.shared();
        if enabled && !policy.enabled {
            return Err("请先开启自动回复总开关".to_string());
        }
        policy.group_enabled = enabled;
        self.update_shared(policy)
    }

    pub fn evaluate(&self, input: AutoReplyEvaluation<'_>) -> AutoReplyDecision {
        let shared = self.shared();
        let profile = self.profile();
        if !shared.enabled {
            return AutoReplyDecision::held("自动回复未开启");
        }
        if input.is_system_or_robot {
            return AutoReplyDecision::held("系统通知或机器人消息");
        }
        if input.is_group && !shared.group_enabled {
            return AutoReplyDecision::held("群聊自动回复未开启");
        }
        if input.is_group && !input.is_mention {
            return AutoReplyDecision::held("群聊消息未明确 @ 本人");
        }
        if profile
            .paused_conversations
            .iter()
            .any(|value| value == input.conversation_id)
        {
            return AutoReplyDecision::held("当前会话自动回复已暂停");
        }
        let whitelisted = if input.is_group {
            profile
                .group_whitelist
                .iter()
                .any(|value| value == input.conversation_id)
        } else {
            profile
                .direct_whitelist
                .iter()
                .any(|value| value == input.target_id)
        };
        if !whitelisted {
            return AutoReplyDecision::held("不在自动回复白名单");
        }
        if let Some(reason) = manual_review_reason(input.content) {
            return AutoReplyDecision::held(reason);
        }
        let (wait, max, mention_back) = wait_config(
            &shared,
            &profile,
            input.target_id,
            input.conversation_id,
            input.is_group,
        );
        let windows = effective_windows(
            &shared,
            &profile,
            input.target_id,
            input.conversation_id,
            input.is_group,
        );
        if !windows.is_empty()
            && !windows
                .iter()
                .any(|window| window_contains(window, &input.now))
        {
            return AutoReplyDecision::held("不在自动回复生效时间");
        }
        AutoReplyDecision {
            allowed: true,
            reason: "allowed".to_string(),
            wait_seconds: wait,
            max_wait_seconds: max,
            mention_back,
        }
    }

    pub fn pause_conversation(
        &self,
        conversation_id: &str,
    ) -> Result<ProfileAutoReplyConfig, String> {
        let mut profile = self.profile();
        if !profile
            .paused_conversations
            .iter()
            .any(|value| value == conversation_id)
        {
            profile
                .paused_conversations
                .push(conversation_id.to_string());
        }
        let should_disable = profile.paused_conversations.len() >= 3;
        let saved = self.update_profile(profile)?;
        if should_disable {
            let mut shared = self.shared();
            shared.enabled = false;
            shared.group_enabled = false;
            let _ = self.update_shared(shared);
        }
        Ok(saved)
    }

    pub fn resume_conversation(
        &self,
        conversation_id: &str,
    ) -> Result<ProfileAutoReplyConfig, String> {
        let mut profile = self.profile();
        profile
            .paused_conversations
            .retain(|value| value != conversation_id);
        self.update_profile(profile)
    }

    pub fn record_attempt(&self, attempt: ReplyAttempt) -> Result<ReplyAttempt, String> {
        let mut attempts = self
            .attempts
            .write()
            .map_err(|_| "auto reply attempts lock poisoned".to_string())?;
        attempts.push(attempt.clone());
        attempts.sort_by_key(|value| std::cmp::Reverse(value.created_at));
        if attempts.len() > 2000 {
            attempts.truncate(2000);
        }
        let payload = serde_json::to_vec_pretty(&*attempts).map_err(|error| error.to_string())?;
        self.attempts_store
            .write(&payload)
            .map_err(|error| error.to_string())?;
        Ok(attempt)
    }

    pub fn attempts(&self, limit: usize) -> Vec<ReplyAttempt> {
        self.attempts
            .read()
            .map(|items| items.iter().take(limit.clamp(1, 200)).cloned().collect())
            .unwrap_or_default()
    }

    pub fn record_style_sample(&self) -> Result<SharedAutoReplyPolicy, String> {
        let mut policy = self.shared();
        policy.calibration.shared_style_samples += 1;
        self.update_shared(policy)
    }

    pub fn record_simulation_test(&self, passed: bool) -> Result<SharedAutoReplyPolicy, String> {
        let mut policy = self.shared();
        if passed {
            policy.calibration.simulation_tests_passed += 1;
            policy.calibration.last_tested_at = Some(Utc::now());
        }
        self.update_shared(policy)
    }
}

fn unique_non_empty(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
        .filter(|item| seen.insert(item.clone()))
        .collect()
}

fn validate_window(window: &TimeWindow) -> Result<(), String> {
    parse_time(&window.start).ok_or_else(|| format!("无效开始时间：{}", window.start))?;
    parse_time(&window.end).ok_or_else(|| format!("无效结束时间：{}", window.end))?;
    Ok(())
}

fn parse_time(value: &str) -> Option<(u32, u32)> {
    let (hour, minute) = value.split_once(':')?;
    let hour = hour.parse::<u32>().ok()?;
    let minute = minute.parse::<u32>().ok()?;
    (hour < 24 && minute < 60).then_some((hour, minute))
}

pub fn window_contains(window: &TimeWindow, now: &DateTime<Local>) -> bool {
    if window.days != "all" {
        let weekday = now.weekday().number_from_monday();
        let allowed = window
            .days
            .split(',')
            .filter_map(|value| value.trim().parse::<u32>().ok())
            .any(|value| value == weekday);
        if !allowed {
            return false;
        }
    }
    let Some((start_hour, start_minute)) = parse_time(&window.start) else {
        return false;
    };
    let Some((end_hour, end_minute)) = parse_time(&window.end) else {
        return false;
    };
    let current = now.hour() * 60 + now.minute();
    let start = start_hour * 60 + start_minute;
    let end = end_hour * 60 + end_minute;
    if start <= end {
        current >= start && current <= end
    } else {
        current >= start || current <= end
    }
}

fn effective_windows(
    shared: &SharedAutoReplyPolicy,
    profile: &ProfileAutoReplyConfig,
    target_id: &str,
    conversation_id: &str,
    is_group: bool,
) -> Vec<TimeWindow> {
    if is_group {
        if let Some(value) = profile.groups.get(conversation_id)
            && !value.active_windows.is_empty()
        {
            return value.active_windows.clone();
        }
        if let Some(value) = profile.people.get(target_id)
            && !value.active_windows.is_empty()
        {
            return value.active_windows.clone();
        }
    } else if let Some(value) = profile.people.get(target_id)
        && !value.active_windows.is_empty()
    {
        return value.active_windows.clone();
    }
    if shared.active_all_day {
        Vec::new()
    } else {
        shared.active_windows.clone()
    }
}

fn wait_config(
    shared: &SharedAutoReplyPolicy,
    profile: &ProfileAutoReplyConfig,
    target_id: &str,
    conversation_id: &str,
    is_group: bool,
) -> (u64, u64, bool) {
    let group_override = is_group
        .then(|| profile.groups.get(conversation_id))
        .flatten();
    let person_override = profile.people.get(target_id);
    let override_value = group_override.or(person_override);
    let wait = override_value
        .and_then(|value| value.wait_seconds)
        .unwrap_or(shared.global_wait_seconds);
    let max = override_value
        .and_then(|value| value.max_wait_seconds)
        .unwrap_or(shared.global_max_wait_seconds)
        .max(wait);
    let mention_back = is_group
        && group_override
            .map(|value| value.mention_back)
            .unwrap_or(false);
    (wait, max, mention_back)
}

fn readiness_reasons(
    shared: &SharedAutoReplyPolicy,
    profile: &ProfileAutoReplyConfig,
    available_style_samples: u32,
) -> Vec<String> {
    let mut reasons = Vec::new();
    if available_style_samples < MIN_STYLE_SAMPLES {
        reasons.push(format!(
            "高质量表达样本不足：{} / {}",
            available_style_samples, MIN_STYLE_SAMPLES
        ));
    }
    if shared.calibration.simulation_tests_passed < MIN_SIMULATION_TESTS {
        reasons.push(format!(
            "模拟回复测试不足：{} / {}",
            shared.calibration.simulation_tests_passed, MIN_SIMULATION_TESTS
        ));
    }
    if !profile.has_whitelist() {
        reasons.push("白名单为空".to_string());
    }
    reasons
}

pub fn manual_review_reason(content: &str) -> Option<String> {
    let normalized = content.to_lowercase();
    let identity = [
        "是不是本人",
        "是不是ai",
        "是ai吗",
        "真人吗",
        "机器人吗",
        "你是本人",
        "你是ai",
        "数字人",
        "分身吗",
        "谁在回复",
        "ai味",
        "一股ai味",
        "腌入味",
        "能工智人",
        "接住",
    ];
    if identity.iter().any(|keyword| normalized.contains(keyword)) {
        return Some("身份质疑".to_string());
    }
    let sensitive = [
        "密码",
        "验证码",
        "密钥",
        "token",
        "工资",
        "薪资",
        "人事",
        "合同",
        "报价",
        "金额",
        "回款",
        "审批",
        "开除",
        "辞退",
        "转账",
        "银行卡",
        "身份证",
    ];
    if sensitive.iter().any(|keyword| normalized.contains(keyword)) {
        return Some("敏感信息或高风险事项".to_string());
    }
    let commitment = [
        "保证",
        "承诺",
        "一定",
        "确定可以",
        "签合同",
        "签署",
        "降价",
        "免费",
    ];
    if commitment
        .iter()
        .any(|keyword| normalized.contains(keyword))
    {
        return Some("需要新的实质承诺".to_string());
    }
    None
}

pub fn draft_policy_reason(draft: &str) -> Option<String> {
    if !draft.chars().any(is_chinese_char) {
        return Some("回复不是中文".to_string());
    }
    let normalized = draft.to_lowercase();
    let identity = ["我是ai", "我不是ai", "我是真人", "我不是机器人", "我是本人"];
    if identity.iter().any(|keyword| normalized.contains(keyword)) {
        return Some("回复涉及身份确认或否认".to_string());
    }
    let commitment = [
        "保证",
        "承诺",
        "今天下班前",
        "明天前",
        "今晚前",
        "周一定",
        "一定完成",
        "确定可以",
        "签约",
        "报价",
        "免费",
    ];
    if commitment
        .iter()
        .any(|keyword| normalized.contains(keyword))
    {
        return Some("回复包含新的实质承诺".to_string());
    }
    None
}

fn is_chinese_char(value: char) -> bool {
    matches!(value, '\u{4e00}'..='\u{9fff}')
}

pub fn reply_edit_ratio(original: &str, final_text: &str) -> f32 {
    if original == final_text {
        return 0.0;
    }
    let left: Vec<char> = original.chars().take(2000).collect();
    let right: Vec<char> = final_text.chars().take(2000).collect();
    let max_len = left.len().max(right.len());
    if max_len == 0 {
        return 0.0;
    }
    let mut previous: Vec<usize> = (0..=right.len()).collect();
    for (i, left_char) in left.iter().enumerate() {
        let mut current = vec![i + 1; right.len() + 1];
        for (j, right_char) in right.iter().enumerate() {
            let substitution = previous[j] + usize::from(left_char != right_char);
            current[j + 1] = (previous[j + 1] + 1).min(current[j] + 1).min(substitution);
        }
        previous = current;
    }
    (previous[right.len()] as f32 / max_len as f32).clamp(0.0, 1.0)
}

pub fn followup_required(text: &str) -> bool {
    let normalized = text.trim().to_lowercase();
    if normalized.is_empty() {
        return false;
    }
    let triggers = [
        "帮",
        "请",
        "麻烦",
        "处理",
        "确认",
        "看一下",
        "看下",
        "同步",
        "安排",
        "整理",
        "跟进",
        "回复",
        "提交",
        "创建",
        "更新",
        "修改",
        "删除",
        "审批",
        "待办",
        "日程",
        "会议",
        "文档",
        "纪要",
        "稍后",
        "晚点",
        "回头",
        "马上",
    ];
    triggers.iter().any(|keyword| normalized.contains(keyword))
}

pub fn system_notification_like(sender: &str, content: &str) -> bool {
    let sender_lower = sender.to_lowercase();
    let content_lower = content.to_lowercase();
    let sender_keywords = [
        "助手",
        "通知",
        "云效",
        "机器人",
        "服务号",
        "工作通知",
        "系统消息",
        "钉钉管理",
    ];
    if sender_keywords
        .iter()
        .any(|keyword| sender_lower.contains(keyword))
    {
        return true;
    }
    [
        "已通过",
        "已拒绝",
        "待处理审批",
        "系统提醒",
        "自动提醒",
        "任务提醒",
    ]
    .iter()
    .any(|keyword| content_lower.contains(keyword))
}

pub fn system_notification_event(event: &Value, sender: &str, content: &str) -> bool {
    if system_notification_like(sender, content) {
        return true;
    }
    for key in [
        "isSystem",
        "is_system",
        "systemMessage",
        "messageType",
        "msgType",
        "contentType",
    ] {
        if let Some(value) = event.get(key) {
            if value.as_bool() == Some(true) {
                return true;
            }
            if let Some(value) = value.as_str() {
                let value = value.to_ascii_lowercase();
                if ["system", "bot", "notification", "robot", "机器人", "系统"]
                    .iter()
                    .any(|keyword| value.contains(keyword))
                {
                    return true;
                }
            }
        }
    }
    false
}

pub struct ReplyRateLimiter {
    limit: usize,
    window: Duration,
    events: AsyncMutex<HashMap<String, Vec<Instant>>>,
}

impl Default for ReplyRateLimiter {
    fn default() -> Self {
        Self {
            limit: 20,
            window: Duration::from_secs(60),
            events: AsyncMutex::new(HashMap::new()),
        }
    }
}

impl ReplyRateLimiter {
    pub async fn record_abnormal(&self, conversation_id: &str) -> bool {
        let now = Instant::now();
        let mut events = self.events.lock().await;
        let items = events.entry(conversation_id.to_string()).or_default();
        items.retain(|value| now.saturating_duration_since(*value) <= self.window);
        items.push(now);
        items.len() > self.limit
    }
}

#[derive(Debug, Clone)]
pub struct ReplySchedule {
    pub generation: u64,
    pub delay: Duration,
}

#[derive(Debug, Clone)]
struct ScheduleState {
    generation: u64,
    first_seen: Instant,
}

#[derive(Default)]
pub struct ReplyScheduler {
    state: AsyncMutex<HashMap<String, ScheduleState>>,
}

impl ReplyScheduler {
    pub async fn schedule(&self, key: &str, wait: Duration, max_wait: Duration) -> ReplySchedule {
        let now = Instant::now();
        let mut states = self.state.lock().await;
        let entry = states
            .entry(key.to_string())
            .or_insert_with(|| ScheduleState {
                generation: 0,
                first_seen: now,
            });
        entry.generation += 1;
        let elapsed = now.saturating_duration_since(entry.first_seen);
        let remaining = max_wait.saturating_sub(elapsed);
        ReplySchedule {
            generation: entry.generation,
            delay: wait.min(remaining).max(Duration::from_millis(1)),
        }
    }

    pub async fn is_current(&self, key: &str, generation: u64) -> bool {
        self.state
            .lock()
            .await
            .get(key)
            .is_some_and(|value| value.generation == generation)
    }

    pub async fn clear(&self, key: &str) {
        self.state.lock().await.remove(key);
    }
}

pub fn suggested_steps(content: &str) -> Vec<Value> {
    let normalized = content.to_lowercase();
    let mut steps = Vec::new();
    if ["会议", "日程", "约"]
        .iter()
        .any(|keyword| normalized.contains(keyword))
    {
        steps.push(serde_json::json!({
            "title": "确认日程并创建会议",
            "tool": "dingtalk.calendar.create",
            "status": "pending"
        }));
    }
    if ["待办", "任务", "跟进", "提醒"]
        .iter()
        .any(|keyword| normalized.contains(keyword))
    {
        steps.push(serde_json::json!({
            "title": "创建或更新待办",
            "tool": "dingtalk.todo.create",
            "status": "pending"
        }));
    }
    if ["文档", "纪要", "方案", "材料"]
        .iter()
        .any(|keyword| normalized.contains(keyword))
    {
        steps.push(serde_json::json!({
            "title": "整理文档内容",
            "tool": "dingtalk.doc.update",
            "status": "pending"
        }));
    }
    if steps.is_empty() {
        steps.push(serde_json::json!({
            "title": "人工确认处理方式",
            "tool": null,
            "status": "pending"
        }));
    }
    steps
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use tempfile::tempdir;

    fn store() -> (tempfile::TempDir, AutoReplyStore) {
        let dir = tempdir().unwrap();
        let store = AutoReplyStore::from_stores(
            JsonStore::file(dir.path().join("shared.json")),
            JsonStore::file(dir.path().join("profile.json")),
            JsonStore::file(dir.path().join("attempts.json")),
        );
        (dir, store)
    }

    fn ready(store: &AutoReplyStore) {
        let mut shared = store.shared();
        shared.calibration.simulation_tests_passed = MIN_SIMULATION_TESTS;
        store.update_shared(shared).unwrap();
        store
            .update_profile(ProfileAutoReplyConfig {
                direct_whitelist: vec!["person:alice".to_string()],
                group_whitelist: vec!["group:1".to_string()],
                ..Default::default()
            })
            .unwrap();
    }

    fn now() -> DateTime<Local> {
        Local.with_ymd_and_hms(2026, 12, 1, 10, 0, 0).unwrap()
    }

    fn eval(
        store: &AutoReplyStore,
        target_id: &str,
        conversation_id: &str,
        is_group: bool,
        is_mention: bool,
        is_system_or_robot: bool,
        content: &str,
    ) -> AutoReplyDecision {
        store.evaluate(AutoReplyEvaluation {
            target_id,
            conversation_id,
            is_group,
            is_mention,
            is_system_or_robot,
            content,
            now: now(),
        })
    }

    #[test]
    fn default_policy_is_disabled_and_chinese() {
        let (_dir, store) = store();
        let policy = store.shared();
        assert!(!policy.enabled);
        assert!(!policy.group_enabled);
        assert_eq!(policy.language, "zh-CN");
        assert_eq!(policy.global_wait_seconds, 60);
        assert_eq!(policy.global_max_wait_seconds, 600);
    }

    #[test]
    fn disabled_policy_never_allows_send() {
        let (_dir, store) = store();
        let decision = eval(
            &store,
            "person:alice",
            "direct:1",
            false,
            false,
            false,
            "在吗",
        );
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "自动回复未开启");
    }

    #[test]
    fn cannot_enable_without_calibration() {
        let (_dir, store) = store();
        let error = store.set_enabled(true, 0).unwrap_err();
        assert!(error.contains("高质量表达样本不足"));
        assert!(error.contains("模拟回复测试不足"));
        assert!(error.contains("白名单为空"));
    }

    #[test]
    fn whitelist_and_group_switches_are_enforced() {
        let (_dir, store) = store();
        ready(&store);
        store.set_enabled(true, MIN_STYLE_SAMPLES).unwrap();
        let direct = eval(
            &store,
            "person:alice",
            "direct:1",
            false,
            false,
            false,
            "在吗",
        );
        assert!(direct.allowed);
        let group = eval(&store, "person:bob", "group:1", true, true, false, "在吗");
        assert!(!group.allowed);
        assert_eq!(group.reason, "群聊自动回复未开启");
        store.set_group_enabled(true).unwrap();
        let group = eval(&store, "person:bob", "group:1", true, true, false, "在吗");
        assert!(group.allowed);
        let not_mentioned = eval(&store, "person:bob", "group:1", true, false, false, "在吗");
        assert!(!not_mentioned.allowed);
    }

    #[test]
    fn direct_whitelist_rejects_unknown_people() {
        let (_dir, store) = store();
        ready(&store);
        store.set_enabled(true, MIN_STYLE_SAMPLES).unwrap();
        let decision = eval(
            &store,
            "person:bob",
            "direct:2",
            false,
            false,
            false,
            "在吗",
        );
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "不在自动回复白名单");
    }

    #[test]
    fn waits_use_target_then_global_precedence() {
        let (_dir, store) = store();
        ready(&store);
        let mut profile = store.profile();
        profile.people.insert(
            "person:alice".to_string(),
            TargetOverride {
                wait_seconds: Some(10),
                max_wait_seconds: Some(120),
                ..Default::default()
            },
        );
        profile.groups.insert(
            "group:1".to_string(),
            TargetOverride {
                wait_seconds: Some(300),
                max_wait_seconds: Some(600),
                mention_back: true,
                ..Default::default()
            },
        );
        store.update_profile(profile).unwrap();
        store.set_enabled(true, MIN_STYLE_SAMPLES).unwrap();
        store.set_group_enabled(true).unwrap();
        let direct = eval(
            &store,
            "person:alice",
            "direct:1",
            false,
            false,
            false,
            "在吗",
        );
        assert_eq!(direct.wait_seconds, 10);
        assert_eq!(direct.max_wait_seconds, 120);
        let group = eval(&store, "person:alice", "group:1", true, true, false, "在吗");
        assert_eq!(group.wait_seconds, 300);
        assert_eq!(group.max_wait_seconds, 600);
        assert!(group.mention_back);
    }

    #[test]
    fn identity_and_sensitive_content_stop_auto_reply() {
        let (_dir, store) = store();
        ready(&store);
        store.set_enabled(true, MIN_STYLE_SAMPLES).unwrap();
        for content in [
            "你是不是本人",
            "把合同价格发我",
            "这个能保证吗",
            "现在说话一股AI味",
            "很有接住的味道",
            "被腌入味了",
            "能工智人",
        ] {
            let decision = eval(
                &store,
                "person:alice",
                "direct:1",
                false,
                false,
                false,
                content,
            );
            assert!(!decision.allowed);
        }
    }

    #[test]
    fn system_and_robot_messages_stop_auto_reply() {
        let (_dir, store) = store();
        ready(&store);
        store.set_enabled(true, MIN_STYLE_SAMPLES).unwrap();
        let decision = eval(
            &store,
            "person:alice",
            "direct:1",
            false,
            false,
            true,
            "请处理审批",
        );
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "系统通知或机器人消息");
    }

    #[test]
    fn draft_must_be_chinese_and_must_not_commit() {
        assert!(draft_policy_reason("收到，我看一下").is_none());
        assert_eq!(
            draft_policy_reason("OK I will check"),
            Some("回复不是中文".to_string())
        );
        assert_eq!(
            draft_policy_reason("我保证明天前完成"),
            Some("回复包含新的实质承诺".to_string())
        );
    }

    #[test]
    fn windows_support_cross_midnight_and_weekdays() {
        let window = TimeWindow {
            days: "all".to_string(),
            start: "22:00".to_string(),
            end: "02:00".to_string(),
        };
        let late = Local.with_ymd_and_hms(2026, 12, 1, 23, 0, 0).unwrap();
        let early = Local.with_ymd_and_hms(2026, 12, 2, 1, 0, 0).unwrap();
        let noon = Local.with_ymd_and_hms(2026, 12, 1, 12, 0, 0).unwrap();
        assert!(window_contains(&window, &late));
        assert!(window_contains(&window, &early));
        assert!(!window_contains(&window, &noon));
    }

    #[test]
    fn repeated_conversation_pauses_disable_global_auto_reply() {
        let (_dir, store) = store();
        ready(&store);
        store.set_enabled(true, MIN_STYLE_SAMPLES).unwrap();
        store.set_group_enabled(true).unwrap();
        store.pause_conversation("c1").unwrap();
        store.pause_conversation("c2").unwrap();
        assert!(store.shared().enabled);
        store.pause_conversation("c3").unwrap();
        assert!(!store.shared().enabled);
        assert!(!store.shared().group_enabled);
        store.resume_conversation("c1").unwrap();
        assert!(!store.shared().enabled);
    }

    #[test]
    fn attempts_are_persisted_and_limited() {
        let (_dir, store) = store();
        let attempt = ReplyAttempt::new("corp:user", None, "direct:1", "person:alice", false);
        store.record_attempt(attempt).unwrap();
        assert_eq!(store.attempts(10).len(), 1);
    }

    #[tokio::test]
    async fn rate_limiter_flags_abnormal_frequency() {
        let limiter = ReplyRateLimiter::default();
        for _ in 0..20 {
            assert!(!limiter.record_abnormal("c1").await);
        }
        assert!(limiter.record_abnormal("c1").await);
        assert!(!limiter.record_abnormal("c2").await);
    }

    #[tokio::test]
    async fn scheduler_resets_wait_but_keeps_max_cap() {
        let scheduler = ReplyScheduler::default();
        let first = scheduler
            .schedule("c1", Duration::from_secs(60), Duration::from_secs(120))
            .await;
        assert_eq!(first.generation, 1);
        assert!(first.delay >= Duration::from_secs(59));
        let second = scheduler
            .schedule("c1", Duration::from_secs(60), Duration::from_secs(120))
            .await;
        assert_eq!(second.generation, 2);
        assert!(scheduler.is_current("c1", second.generation).await);
        assert!(!scheduler.is_current("c1", first.generation).await);
        scheduler.clear("c1").await;
        assert!(!scheduler.is_current("c1", second.generation).await);
    }

    #[test]
    fn edit_ratio_is_normalized() {
        assert_eq!(reply_edit_ratio("收到", "收到"), 0.0);
        let ratio = reply_edit_ratio("收到，我看一下", "收到，我确认后回复你");
        assert!(ratio > 0.0 && ratio <= 1.0);
    }

    #[test]
    fn system_event_metadata_is_detected() {
        assert!(system_notification_event(
            &serde_json::json!({ "messageType": "system_notification" }),
            "未知发送者",
            "内容"
        ));
        assert!(system_notification_event(
            &serde_json::json!({ "isSystem": true }),
            "某个名字",
            "内容"
        ));
        assert!(!system_notification_event(
            &serde_json::json!({ "messageType": "text" }),
            "kira",
            "在吗"
        ));
    }

    #[test]
    fn followup_and_suggested_steps_are_detected() {
        assert!(followup_required("收到，我看一下"));
        assert!(!followup_required("好的，谢谢"));
        let steps = suggested_steps("帮忙安排会议并创建待办");
        assert_eq!(steps.len(), 2);
    }
}

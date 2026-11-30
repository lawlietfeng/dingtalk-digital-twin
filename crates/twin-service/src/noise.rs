use serde_json::Value;
use std::collections::HashSet;

const SYSTEM_SENDER_KEYWORDS: &[&str] = &[
    "助手",
    "通知",
    "云效",
    "机器人",
    "服务号",
    "工作通知",
    "系统消息",
    "钉钉管理",
];

/// 一条待判定消息的最小信息，避免噪音判定耦合到 DWS 事件结构。
pub struct NoiseInput<'a> {
    pub sender: &'a str,
    pub sender_id: Option<&'a str>,
    pub content: &'a str,
    pub ai_sent: bool,
    pub conversation_id: &'a str,
}

/// 噪音判定所需的策略。
pub struct NoisePolicy<'a> {
    pub owner: &'a MessageOwner,
    pub keywords: &'a [String],
    pub ignored_conversations: &'a HashSet<String>,
}

#[derive(Default)]
pub struct MessageOwner {
    pub name: String,
    pub open_id: Option<String>,
}

impl MessageOwner {
    pub fn matches_sender(&self, sender: &str, sender_id: Option<&str>) -> bool {
        match (
            self.open_id.as_deref(),
            sender_id.filter(|id| !id.is_empty()),
        ) {
            (Some(owner_id), Some(sender_id)) => sender_id == owner_id,
            _ => !self.name.is_empty() && sender.trim() == self.name,
        }
    }
}

/// 实时事件和聊天历史使用不同的发送人字段。
pub fn sender_open_id(message: &Value) -> Option<&str> {
    [
        "sender_open_dingtalk_id",
        "senderOpenDingtalkId",
        "senderId",
    ]
    .into_iter()
    .filter_map(|key| message.get(key).and_then(Value::as_str))
    .map(str::trim)
    .find(|id| !id.is_empty() && *id != "unknown")
}

/// 只有明确的真值才算 AI/DWS 发送，缺失、null、false 都不是。
pub fn ai_sent_flag(event: &Value) -> bool {
    ["messageAiSendFlag", "message_ai_send_flag"]
        .iter()
        .filter_map(|key| event.get(*key))
        .any(|flag| match flag {
            Value::Bool(value) => *value,
            Value::String(value) => {
                let value = value.trim().to_ascii_lowercase();
                !value.is_empty() && value != "false" && value != "0"
            }
            Value::Number(value) => value.as_i64().unwrap_or(0) != 0,
            _ => false,
        })
}

/// 判断一条入站消息是否应该跳过，不生成待确认任务。
pub fn noise_reason(input: &NoiseInput<'_>, policy: &NoisePolicy<'_>) -> Option<String> {
    let sender = input.sender.trim();
    let content = input.content.trim();

    if !input.conversation_id.is_empty()
        && policy.ignored_conversations.contains(input.conversation_id)
    {
        return Some("ignored_conversation".to_string());
    }
    if content.is_empty() {
        return Some("empty_content".to_string());
    }
    if policy.owner.matches_sender(sender, input.sender_id) {
        return Some("self_message".to_string());
    }
    if input.ai_sent {
        return Some("ai_sent".to_string());
    }
    for keyword in SYSTEM_SENDER_KEYWORDS
        .iter()
        .map(|value| value.to_string())
        .chain(policy.keywords.iter().cloned())
    {
        if sender.contains(&keyword) {
            return Some(format!("system_sender:{keyword}"));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn policy<'a>(
        owner: &'a MessageOwner,
        keywords: &'a [String],
        ignored: &'a HashSet<String>,
    ) -> NoisePolicy<'a> {
        NoisePolicy {
            owner,
            keywords,
            ignored_conversations: ignored,
        }
    }

    #[test]
    fn filters_self_and_system_messages() {
        let ignored = HashSet::new();
        let keywords = Vec::new();
        let owner = MessageOwner {
            name: "Lawliet 林锋".to_string(),
            ..Default::default()
        };
        let policy = policy(&owner, &keywords, &ignored);

        let input = NoiseInput {
            sender: "Lawliet 林锋",
            sender_id: None,
            content: "hi",
            ai_sent: false,
            conversation_id: "c1",
        };
        assert_eq!(
            noise_reason(&input, &policy),
            Some("self_message".to_string())
        );

        let input = NoiseInput {
            sender: "钉钉管理助手",
            sender_id: None,
            content: "通知",
            ai_sent: false,
            conversation_id: "c1",
        };
        assert!(noise_reason(&input, &policy).is_some());

        let input = NoiseInput {
            sender: "云效",
            sender_id: None,
            content: "构建完成",
            ai_sent: false,
            conversation_id: "c1",
        };
        assert!(noise_reason(&input, &policy).is_some());
    }

    #[test]
    fn keeps_real_people() {
        let ignored = HashSet::new();
        let keywords = Vec::new();
        let owner = MessageOwner {
            name: "Lawliet 林锋".to_string(),
            ..Default::default()
        };
        let policy = policy(&owner, &keywords, &ignored);
        let input = NoiseInput {
            sender: "kira",
            sender_id: None,
            content: "在吗",
            ai_sent: false,
            conversation_id: "c1",
        };
        assert_eq!(noise_reason(&input, &policy), None);
    }

    #[test]
    fn ignores_marked_conversation_even_for_real_people() {
        let mut ignored = HashSet::new();
        ignored.insert("c-ignored".to_string());
        let keywords = Vec::new();
        let owner = MessageOwner {
            name: "Lawliet 林锋".to_string(),
            ..Default::default()
        };
        let policy = policy(&owner, &keywords, &ignored);
        let input = NoiseInput {
            sender: "kira",
            sender_id: None,
            content: "在吗",
            ai_sent: false,
            conversation_id: "c-ignored",
        };
        assert_eq!(
            noise_reason(&input, &policy),
            Some("ignored_conversation".to_string())
        );
        let input = NoiseInput {
            sender: "kira",
            sender_id: None,
            content: "在吗",
            ai_sent: false,
            conversation_id: "c-other",
        };
        assert_eq!(noise_reason(&input, &policy), None);
    }

    #[test]
    fn identifies_owner_by_id_when_display_name_changes() {
        let owner = MessageOwner {
            name: "显示名".to_string(),
            open_id: Some("owner-id".to_string()),
        };
        assert!(owner.matches_sender("企业花名", Some("owner-id")));
        assert!(!owner.matches_sender("显示名", Some("other-id")));
        assert!(owner.matches_sender("显示名", None));
        let live = json!({"sender_open_dingtalk_id": "owner-id"});
        let history = json!({"sender_open_dingtalk_id": null, "senderId": "owner-id"});
        assert!(owner.matches_sender("企业花名", sender_open_id(&live)));
        assert!(owner.matches_sender("企业花名", sender_open_id(&history)));
    }

    #[test]
    fn only_truthy_ai_flags_are_filtered() {
        assert!(ai_sent_flag(&json!({ "messageAiSendFlag": true })));
        assert!(ai_sent_flag(&json!({ "messageAiSendFlag": "DWS" })));
        assert!(!ai_sent_flag(&json!({ "messageAiSendFlag": false })));
        assert!(!ai_sent_flag(&json!({ "messageAiSendFlag": null })));
        assert!(!ai_sent_flag(&json!({})));
    }
}

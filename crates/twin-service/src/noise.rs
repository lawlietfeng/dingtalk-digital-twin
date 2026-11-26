use serde_json::Value;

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

/// 判断一条入站消息是否应该跳过，不生成待确认任务。
pub fn noise_reason(event: &Value, my_name: &str, keywords: &[String]) -> Option<String> {
    let sender = event
        .get("sender")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let content = event
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();

    if content.is_empty() {
        return Some("empty_content".to_string());
    }
    if !my_name.is_empty() && sender == my_name {
        return Some("self_message".to_string());
    }
    if event.get("messageAiSendFlag").is_some() || event.get("message_ai_send_flag").is_some() {
        return Some("ai_sent".to_string());
    }
    for keyword in SYSTEM_SENDER_KEYWORDS
        .iter()
        .map(|value| value.to_string())
        .chain(keywords.iter().cloned())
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

    #[test]
    fn filters_self_and_system_messages() {
        let event = json!({ "sender": "Lawliet 林锋", "content": "hi" });
        assert_eq!(
            noise_reason(&event, "Lawliet 林锋", &[]),
            Some("self_message".to_string())
        );

        let event = json!({ "sender": "钉钉管理助手", "content": "通知" });
        assert!(noise_reason(&event, "Lawliet 林锋", &[]).is_some());

        let event = json!({ "sender": "云效", "content": "构建完成" });
        assert!(noise_reason(&event, "Lawliet 林锋", &[]).is_some());
    }

    #[test]
    fn keeps_real_people() {
        let event = json!({ "sender": "kira", "content": "在吗" });
        assert_eq!(noise_reason(&event, "Lawliet 林锋", &[]), None);
    }
}

use serde_json::Value;
use std::path::Path;
use thiserror::Error;

#[derive(Debug, Clone)]
pub struct DwsClient {
    binary: String,
    profile: Option<String>,
}

#[derive(Debug, Error)]
pub enum DwsError {
    #[error("failed to start DWS: {0}")]
    StartFailed(String),
    #[error("DWS exited with code {code}: {stderr}")]
    CommandFailed { code: i32, stderr: String },
    #[error("DWS returned invalid JSON: {0}")]
    InvalidJson(String),
}

impl Default for DwsClient {
    fn default() -> Self {
        Self {
            binary: "dws".to_string(),
            profile: None,
        }
    }
}

impl DwsClient {
    pub fn new(binary: impl Into<String>) -> Self {
        Self {
            binary: binary.into(),
            profile: None,
        }
    }

    pub fn with_profile(mut self, profile: Option<String>) -> Self {
        self.profile = profile.filter(|value| !value.trim().is_empty());
        self
    }

    pub fn binary(&self) -> &str {
        &self.binary
    }

    pub fn profile(&self) -> Option<&str> {
        self.profile.as_deref()
    }

    fn profile_args(&self) -> Vec<String> {
        self.profile
            .as_ref()
            .map(|profile| vec!["--profile".to_string(), profile.clone()])
            .unwrap_or_default()
    }

    fn owned_args(&self, args: &[String]) -> Vec<String> {
        let mut result = self.profile_args();
        result.extend(args.iter().cloned());
        result
    }

    fn borrowed_args<'a>(&self, args: &'a [&'a str]) -> Vec<String> {
        let mut result = self.profile_args();
        result.extend(args.iter().map(|value| (*value).to_string()));
        result
    }

    pub async fn run_json(&self, args: &[&str]) -> Result<Value, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .args(self.borrowed_args(args))
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;

        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: format!(
                    "{}{}",
                    String::from_utf8_lossy(&output.stderr),
                    String::from_utf8_lossy(&output.stdout)
                ),
            });
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str(stdout.trim())
            .map_err(|error| DwsError::InvalidJson(format!("{error}: {stdout}")))
    }

    async fn run_json_allow_partial(&self, args: &[&str]) -> Result<Value, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .args(self.borrowed_args(args))
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        if let Ok(value) = serde_json::from_str::<Value>(stdout.trim()) {
            return Ok(value);
        }
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: format!("{}{}", String::from_utf8_lossy(&output.stderr), stdout),
            });
        }
        Err(DwsError::InvalidJson(stdout.to_string()))
    }

    async fn run_json_owned(&self, args: &[String]) -> Result<Value, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .args(self.owned_args(args))
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: format!(
                    "{}{}",
                    String::from_utf8_lossy(&output.stderr),
                    String::from_utf8_lossy(&output.stdout)
                ),
            });
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str(stdout.trim())
            .map_err(|error| DwsError::InvalidJson(format!("{error}: {stdout}")))
    }

    /// 在指定工作目录里执行 DWS 命令（用于相对路径上传等场景）。
    pub async fn run_json_in_dir(&self, args: &[&str], dir: &Path) -> Result<Value, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .args(self.borrowed_args(args))
            .current_dir(dir)
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: format!(
                    "{}{}",
                    String::from_utf8_lossy(&output.stderr),
                    String::from_utf8_lossy(&output.stdout)
                ),
            });
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str(stdout.trim())
            .map_err(|error| DwsError::InvalidJson(format!("{error}: {stdout}")))
    }

    /// 下载消息里的图片/文件资源，返回 DWS 的 JSON（含 localPath）。
    pub async fn download_media(
        &self,
        resource_id: &str,
        message_id: &str,
        conversation_id: &str,
        output_dir: &Path,
    ) -> Result<Value, DwsError> {
        let mut args = self.profile_args();
        args.extend([
            "chat".to_string(),
            "+messages-resource-download".to_string(),
            "--resource-id".to_string(),
            resource_id.to_string(),
            "--message-id".to_string(),
            message_id.to_string(),
            "--open-conversation-id".to_string(),
            conversation_id.to_string(),
            "--output".to_string(),
            ".".to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ]);
        let output = tokio::process::Command::new(&self.binary)
            .args(args)
            .current_dir(output_dir)
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: format!(
                    "{}{}",
                    String::from_utf8_lossy(&output.stderr),
                    String::from_utf8_lossy(&output.stdout)
                ),
            });
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str(stdout.trim())
            .map_err(|error| DwsError::InvalidJson(format!("{error}: {stdout}")))
    }

    /// 读取指定会话最近的消息（只读）。
    pub async fn list_messages(
        &self,
        conversation_id: &str,
        limit: u32,
    ) -> Result<Value, DwsError> {
        let limit = limit.to_string();
        self.run_json(&[
            "chat",
            "+chat-messages",
            "--conversation-id",
            conversation_id,
            "--limit",
            &limit,
            "--yes",
            "-f",
            "json",
        ])
        .await
    }

    /// 读取一页消息，并支持用 nextPageToken 继续读取更早的消息。
    pub async fn list_messages_page(
        &self,
        conversation_id: &str,
        limit: u32,
        page_token: Option<&str>,
    ) -> Result<Value, DwsError> {
        let limit = limit.to_string();
        let mut args = vec![
            "chat",
            "+chat-messages",
            "--conversation-id",
            conversation_id,
            "--limit",
            &limit,
            "--yes",
            "-f",
            "json",
        ];
        if let Some(page_token) = page_token {
            args.push("--page-token");
            args.push(page_token);
        }
        self.run_json(&args).await
    }
    /// 读取指定时间范围内的会话消息，用于断线补偿。
    pub async fn list_messages_since(
        &self,
        conversation_id: &str,
        start: &str,
        end: &str,
        max_items: u32,
    ) -> Result<Value, DwsError> {
        let limit = max_items.to_string();
        self.run_json(&[
            "chat",
            "+chat-messages",
            "--conversation-id",
            conversation_id,
            "--start",
            start,
            "--end",
            end,
            "--order",
            "asc",
            "--page-all",
            "--max-items",
            &limit,
            "--yes",
            "-f",
            "json",
        ])
        .await
    }

    /// 列出当前用户加入的会话（群聊 + 单聊）。
    pub async fn list_conversations(&self) -> Result<Value, DwsError> {
        // DWS 在部分环境下会返回完整 JSON 但以非零退出码提示分页可能不完整。
        // 这里保留已读取的会话，调用方通过 complete/partial 字段决定是否提示。
        self.run_json_allow_partial(&[
            "chat",
            "+chat-list",
            "--types",
            "group,p2p",
            "--page-size",
            "100",
            "--page-all",
            "--yes",
            "-f",
            "json",
        ])
        .await
    }

    pub async fn send_message(
        &self,
        target_open_dingtalk_id: &str,
        content: &str,
        idempotency_key: &str,
    ) -> Result<Value, DwsError> {
        self.send_with_target(
            "--open-dingtalk-id",
            target_open_dingtalk_id,
            content,
            idempotency_key,
        )
        .await
    }

    /// 以本人身份向群聊发送消息。群聊必须使用 openConversationId，不能使用发送人 ID。
    pub async fn send_group_message(
        &self,
        conversation_id: &str,
        content: &str,
        idempotency_key: &str,
    ) -> Result<Value, DwsError> {
        self.send_with_target(
            "--conversation-id",
            conversation_id,
            content,
            idempotency_key,
        )
        .await
    }

    async fn send_with_target(
        &self,
        target_flag: &str,
        target: &str,
        content: &str,
        idempotency_key: &str,
    ) -> Result<Value, DwsError> {
        self.run_json_owned(&build_send_args(
            target_flag,
            target,
            content,
            idempotency_key,
        ))
        .await
    }

    pub async fn query_send_status(&self, open_task_id: &str) -> Result<Value, DwsError> {
        let args = vec![
            "chat".to_string(),
            "message".to_string(),
            "query-send-status".to_string(),
            "--open-task-id".to_string(),
            open_task_id.to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn mark_read(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Value, DwsError> {
        let args = vec![
            "chat".to_string(),
            "+conversation-mark-read".to_string(),
            "--conversation-id".to_string(),
            conversation_id.to_string(),
            "--message-id".to_string(),
            message_id.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn clear_red_point(&self, conversation_id: &str) -> Result<Value, DwsError> {
        let args = vec![
            "chat".to_string(),
            "+conversation-clear-red-point".to_string(),
            "--conversation-id".to_string(),
            conversation_id.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn stop_event(&self, subscribe_id: &str) -> Result<Value, DwsError> {
        let args = vec![
            "event".to_string(),
            "stop".to_string(),
            subscribe_id.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn calendar_today(&self) -> Result<Value, DwsError> {
        self.run_json(&["calendar", "+today", "-f", "json"]).await
    }

    pub async fn calendar_week(&self) -> Result<Value, DwsError> {
        self.run_json(&["calendar", "+week", "-f", "json"]).await
    }

    pub async fn calendar_create(
        &self,
        title: &str,
        start: &str,
        end: &str,
        attendees: &[String],
    ) -> Result<Value, DwsError> {
        let mut args = vec![
            "calendar".to_string(),
            "+create".to_string(),
            "--title".to_string(),
            title.to_string(),
            "--start".to_string(),
            start.to_string(),
            "--end".to_string(),
            end.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        if !attendees.is_empty() {
            args.push("--attendees".to_string());
            args.push(attendees.join(","));
        }
        self.run_json_owned(&args).await
    }

    pub async fn calendar_reschedule(
        &self,
        event_id: &str,
        start: &str,
        end: &str,
    ) -> Result<Value, DwsError> {
        let args = vec![
            "calendar".to_string(),
            "+reschedule".to_string(),
            "--event".to_string(),
            event_id.to_string(),
            "--start".to_string(),
            start.to_string(),
            "--end".to_string(),
            end.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn calendar_cancel(&self, event_id: &str) -> Result<Value, DwsError> {
        let args = vec![
            "calendar".to_string(),
            "+cancel-event".to_string(),
            "--event".to_string(),
            event_id.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn todo_related(&self) -> Result<Value, DwsError> {
        self.run_json(&["todo", "+get-related-tasks", "-f", "json"])
            .await
    }

    pub async fn todo_get(&self, task_id: &str) -> Result<Value, DwsError> {
        self.run_json(&["todo", "+get", "--task-id", task_id, "-f", "json"])
            .await
    }

    pub async fn todo_create(
        &self,
        title: &str,
        executors: &[String],
        due: Option<&str>,
        priority: Option<u8>,
    ) -> Result<Value, DwsError> {
        let mut args = vec![
            "todo".to_string(),
            "+create".to_string(),
            "--title".to_string(),
            title.to_string(),
            "--executors".to_string(),
            executors.join(","),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        if let Some(due) = due {
            args.push("--due".to_string());
            args.push(due.to_string());
        }
        if let Some(priority) = priority {
            args.push("--priority".to_string());
            args.push(priority.to_string());
        }
        self.run_json_owned(&args).await
    }

    pub async fn todo_update(
        &self,
        task_id: &str,
        title: Option<&str>,
        due: Option<&str>,
        priority: Option<u8>,
    ) -> Result<Value, DwsError> {
        let mut args = vec![
            "todo".to_string(),
            "+update".to_string(),
            "--task-id".to_string(),
            task_id.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        if let Some(title) = title {
            args.push("--title".to_string());
            args.push(title.to_string());
        }
        if let Some(due) = due {
            args.push("--due".to_string());
            args.push(due.to_string());
        }
        if let Some(priority) = priority {
            args.push("--priority".to_string());
            args.push(priority.to_string());
        }
        self.run_json_owned(&args).await
    }

    pub async fn todo_complete(&self, task_id: &str) -> Result<Value, DwsError> {
        let args = vec![
            "todo".to_string(),
            "+complete".to_string(),
            "--task-id".to_string(),
            task_id.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn todo_delete(&self, task_id: &str) -> Result<Value, DwsError> {
        let args = vec![
            "todo".to_string(),
            "task".to_string(),
            "delete".to_string(),
            "--task-id".to_string(),
            task_id.to_string(),
            "--yes".to_string(),
            "-f".to_string(),
            "json".to_string(),
        ];
        self.run_json_owned(&args).await
    }

    pub async fn auth_status(&self) -> Result<Value, DwsError> {
        self.run_json(&["auth", "status", "-f", "json"]).await
    }

    pub async fn self_profile(&self) -> Result<Value, DwsError> {
        self.run_json(&["contact", "user", "get-self", "-f", "json"])
            .await
    }

    pub async fn unread_chats(&self) -> Result<Value, DwsError> {
        self.run_json(&["chat", "+unread-chats", "-f", "json"])
            .await
    }

    /// 读取群成员，只取真人用户，机器人单独跳过。
    pub async fn chat_members(&self, conversation_id: &str) -> Result<Value, DwsError> {
        self.run_json(&[
            "chat",
            "+chat-members-list",
            "--conversation-id",
            conversation_id,
            "--member-types",
            "user",
            "--page-limit",
            "10",
            "--yes",
            "-f",
            "json",
        ])
        .await
    }

    pub async fn version(&self) -> Result<String, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .arg("--version")
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: format!(
                    "{}{}",
                    String::from_utf8_lossy(&output.stderr),
                    String::from_utf8_lossy(&output.stdout)
                ),
            });
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
}

fn build_send_args(
    target_flag: &str,
    target: &str,
    content: &str,
    idempotency_key: &str,
) -> Vec<String> {
    vec![
        "chat".to_string(),
        "message".to_string(),
        "send".to_string(),
        target_flag.to_string(),
        target.to_string(),
        "--content".to_string(),
        content.to_string(),
        "--ai-tag=false".to_string(),
        "--idempotency-key".to_string(),
        idempotency_key.to_string(),
        "--yes".to_string(),
        "-f".to_string(),
        "json".to_string(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_binary_is_dws() {
        assert_eq!(DwsClient::default().binary, "dws");
    }

    #[test]
    fn group_send_uses_conversation_id_not_sender_id() {
        let args = build_send_args("--conversation-id", "cid-group", "hello", "key");
        assert!(args.iter().any(|value| value == "--conversation-id"));
        assert!(args.iter().any(|value| value == "cid-group"));
        assert!(!args.iter().any(|value| value == "--open-dingtalk-id"));
        assert!(args.iter().any(|value| value == "--ai-tag=false"));
    }

    #[test]
    fn profile_is_prepended_to_owned_args() {
        let client = DwsClient::new("dws").with_profile(Some("corp:user".to_string()));
        let args = client.owned_args(&["auth".to_string(), "status".to_string()]);
        assert_eq!(args[0], "--profile");
        assert_eq!(args[1], "corp:user");
        assert_eq!(args[2], "auth");
    }
}

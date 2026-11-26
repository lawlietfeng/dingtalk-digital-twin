use serde_json::Value;
use std::path::Path;
use thiserror::Error;

#[derive(Debug, Clone)]
pub struct DwsClient {
    binary: String,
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
        }
    }
}

impl DwsClient {
    pub fn new(binary: impl Into<String>) -> Self {
        Self {
            binary: binary.into(),
        }
    }

    pub fn binary(&self) -> &str {
        &self.binary
    }

    pub async fn run_json(&self, args: &[&str]) -> Result<Value, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .args(args)
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;

        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: String::from_utf8_lossy(&output.stderr).to_string(),
            });
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str(stdout.trim())
            .map_err(|error| DwsError::InvalidJson(format!("{error}: {stdout}")))
    }

    async fn run_json_owned(&self, args: &[String]) -> Result<Value, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .args(args)
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: String::from_utf8_lossy(&output.stderr).to_string(),
            });
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str(stdout.trim())
            .map_err(|error| DwsError::InvalidJson(format!("{error}: {stdout}")))
    }

    /// 在指定工作目录里执行 DWS 命令（用于相对路径上传等场景）。
    pub async fn run_json_in_dir(&self, args: &[&str], dir: &Path) -> Result<Value, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .args(args)
            .current_dir(dir)
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: String::from_utf8_lossy(&output.stderr).to_string(),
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
        let output = tokio::process::Command::new(&self.binary)
            .args([
                "chat",
                "+messages-resource-download",
                "--resource-id",
                resource_id,
                "--message-id",
                message_id,
                "--open-conversation-id",
                conversation_id,
                "--output",
                ".",
                "--yes",
                "-f",
                "json",
            ])
            .current_dir(output_dir)
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: String::from_utf8_lossy(&output.stderr).to_string(),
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
    /// 列出当前用户加入的会话（群聊 + 单聊），自动读取全部页。
    pub async fn list_conversations(&self) -> Result<Value, DwsError> {
        self.run_json(&[
            "chat",
            "+chat-list",
            "--types",
            "group,p2p",
            "--page-size",
            "100",
            "--page-all",
            "--page-limit",
            "20",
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

    pub async fn version(&self) -> Result<String, DwsError> {
        let output = tokio::process::Command::new(&self.binary)
            .arg("--version")
            .output()
            .await
            .map_err(|error| DwsError::StartFailed(error.to_string()))?;
        if !output.status.success() {
            return Err(DwsError::CommandFailed {
                code: output.status.code().unwrap_or(-1),
                stderr: String::from_utf8_lossy(&output.stderr).to_string(),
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
}

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use thiserror::Error;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentInfo {
    pub id: String,
    pub display_name: String,
    pub installed: bool,
    pub version: Option<String>,
    pub capabilities: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SandboxMode {
    ReadOnly,
    WorkspaceWrite,
    DangerFullAccess,
}

impl SandboxMode {
    pub fn codex_arg(&self) -> &'static str {
        match self {
            Self::ReadOnly => "read-only",
            Self::WorkspaceWrite => "workspace-write",
            Self::DangerFullAccess => "danger-full-access",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodexRunRequest {
    pub workspace: PathBuf,
    pub prompt: String,
    pub sandbox: SandboxMode,
    pub model: Option<String>,
    pub output_schema: Option<PathBuf>,
    pub output_last_message: Option<PathBuf>,
    pub ephemeral: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodexRunResult {
    pub exit_code: i32,
    pub thread_id: Option<String>,
    pub final_message: Option<String>,
    pub usage: Option<Value>,
    pub events: Vec<Value>,
    pub stderr: String,
}

#[derive(Debug, Error)]
pub enum AgentError {
    #[error("agent process failed to start: {0}")]
    StartFailed(String),
    #[error("agent process failed: {0}")]
    ProcessFailed(String),
    #[error("invalid agent output: {0}")]
    InvalidOutput(String),
}

/// 解析 codex 可执行文件位置。
///
/// 桌面端进程不一定继承开发终端里的 PATH，因此按顺序查找：
/// 1. CODEX_BIN 环境变量
/// 2. PATH 中的 codex
/// 3. `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe`
/// 4. `%APPDATA%\npm\codex.cmd`
pub fn resolve_codex_binary() -> std::ffi::OsString {
    if let Ok(value) = std::env::var("CODEX_BIN")
        && !value.trim().is_empty()
    {
        return value.into();
    }
    let path_probe = Command::new("codex").arg("--version").output();
    if path_probe
        .map(|output| output.status.success())
        .unwrap_or(false)
    {
        return "codex".into();
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let dir = std::path::PathBuf::from(local)
            .join("OpenAI")
            .join("Codex")
            .join("bin");
        if let Ok(entries) = std::fs::read_dir(dir) {
            let mut candidates: Vec<std::path::PathBuf> = entries
                .flatten()
                .map(|entry| entry.path().join("codex.exe"))
                .filter(|path| path.exists())
                .collect();
            candidates.sort();
            if let Some(path) = candidates.pop() {
                return path.into_os_string();
            }
        }
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let cmd = std::path::PathBuf::from(appdata)
            .join("npm")
            .join("codex.cmd");
        if cmd.exists() {
            return cmd.into_os_string();
        }
    }
    "codex".into()
}

#[derive(Debug, Clone, Default)]
pub struct CodexAdapter;

impl CodexAdapter {
    pub fn detect(&self) -> AgentInfo {
        let output = Command::new(resolve_codex_binary())
            .arg("--version")
            .output();
        match output {
            Ok(output) if output.status.success() => AgentInfo {
                id: "codex".to_string(),
                display_name: "Codex".to_string(),
                installed: true,
                version: Some(String::from_utf8_lossy(&output.stdout).trim().to_string()),
                capabilities: vec![
                    "text".to_string(),
                    "tools".to_string(),
                    "shell".to_string(),
                    "file".to_string(),
                    "jsonl".to_string(),
                    "resume".to_string(),
                    "structured_output".to_string(),
                ],
                error: None,
            },
            Ok(output) => AgentInfo {
                id: "codex".to_string(),
                display_name: "Codex".to_string(),
                installed: false,
                version: None,
                capabilities: vec![],
                error: Some(String::from_utf8_lossy(&output.stderr).trim().to_string()),
            },
            Err(error) => AgentInfo {
                id: "codex".to_string(),
                display_name: "Codex".to_string(),
                installed: false,
                version: None,
                capabilities: vec![],
                error: Some(error.to_string()),
            },
        }
    }

    pub fn build_args(&self, request: &CodexRunRequest) -> Result<Vec<String>, AgentError> {
        if !request.workspace.exists() {
            return Err(AgentError::StartFailed(format!(
                "workspace does not exist: {}",
                request.workspace.display()
            )));
        }
        let mut args = vec![
            "exec".to_string(),
            "--json".to_string(),
            "-s".to_string(),
            request.sandbox.codex_arg().to_string(),
            "-C".to_string(),
            request.workspace.display().to_string(),
            "--skip-git-repo-check".to_string(),
        ];
        if let Some(model) = &request.model {
            args.push("--model".to_string());
            args.push(model.clone());
        }
        if let Some(schema) = &request.output_schema {
            args.push("--output-schema".to_string());
            args.push(schema.display().to_string());
        }
        if let Some(path) = &request.output_last_message {
            args.push("--output-last-message".to_string());
            args.push(path.display().to_string());
        }
        if request.ephemeral {
            args.push("--ephemeral".to_string());
        }
        args.push(request.prompt.clone());
        Ok(args)
    }

    pub async fn run(&self, request: CodexRunRequest) -> Result<CodexRunResult, AgentError> {
        let args = self.build_args(&request)?;
        let output = tokio::process::Command::new(resolve_codex_binary())
            .args(args)
            .output()
            .await
            .map_err(|error| AgentError::StartFailed(error.to_string()))?;

        let exit_code = output.status.code().unwrap_or(-1);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        let mut events = Vec::new();
        let mut thread_id = None;
        let mut final_message = None;
        let mut usage = None;

        for line in stdout.lines().filter(|line| !line.trim().is_empty()) {
            let event: Value = serde_json::from_str(line)
                .map_err(|error| AgentError::InvalidOutput(format!("{error}: {line}")))?;
            match event.get("type").and_then(Value::as_str) {
                Some("thread.started") => {
                    thread_id = event
                        .get("thread_id")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned);
                }
                Some("item.completed") => {
                    if event.pointer("/item/type").and_then(Value::as_str) == Some("agent_message")
                    {
                        final_message = event
                            .pointer("/item/text")
                            .and_then(Value::as_str)
                            .map(ToOwned::to_owned);
                    }
                }
                Some("turn.completed") => {
                    usage = event.get("usage").cloned();
                }
                _ => {}
            }
            events.push(event);
        }

        Ok(CodexRunResult {
            exit_code,
            thread_id,
            final_message,
            usage,
            events,
            stderr,
        })
    }
}

pub fn validate_workspace(path: &Path) -> bool {
    path.is_dir()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_codex_command_with_sandbox_and_workspace() {
        let adapter = CodexAdapter;
        let request = CodexRunRequest {
            workspace: std::env::temp_dir(),
            prompt: "test".to_string(),
            sandbox: SandboxMode::WorkspaceWrite,
            model: Some("test-model".to_string()),
            output_schema: None,
            output_last_message: None,
            ephemeral: true,
        };
        let args = adapter.build_args(&request).unwrap();
        assert!(args.contains(&"workspace-write".to_string()));
        assert!(args.contains(&"--ephemeral".to_string()));
        assert_eq!(args.last().map(String::as_str), Some("test"));
    }

    #[test]
    fn rejects_missing_workspace() {
        let adapter = CodexAdapter;
        let request = CodexRunRequest {
            workspace: PathBuf::from("Z:/definitely-missing"),
            prompt: "test".to_string(),
            sandbox: SandboxMode::ReadOnly,
            model: None,
            output_schema: None,
            output_last_message: None,
            ephemeral: true,
        };
        assert!(adapter.build_args(&request).is_err());
    }
}

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, BufReader};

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
    pub env: Vec<(String, String)>,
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
    #[error("agent task canceled")]
    Canceled,
    #[error("agent task timed out")]
    TimedOut,
    #[error("agent attempted forbidden tool: {0}")]
    ForbiddenTool(String),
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
    #[cfg(target_os = "macos")]
    for candidate in [
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
        "/Applications/Codex.app/Contents/Resources/codex",
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
    ] {
        if Command::new(candidate)
            .arg("--version")
            .output()
            .is_ok_and(|output| output.status.success())
        {
            return candidate.into();
        }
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

/// Agent 守卫目录：放置 DWS 拦截 shim 和越权调用日志。
pub fn guard_dir() -> PathBuf {
    std::env::temp_dir().join("twin-agent-guard")
}

pub fn guard_log_path() -> PathBuf {
    guard_dir().join("guard.jsonl")
}

#[cfg(windows)]
const DWS_SHIM: &str = "dws.cmd";
#[cfg(unix)]
const DWS_SHIM: &str = "dws";

#[cfg(windows)]
fn ensure_guard_shim() -> Option<PathBuf> {
    let dir = guard_dir();
    std::fs::create_dir_all(&dir).ok()?;
    let cmd = dir.join(DWS_SHIM);
    let ps1 = dir.join("dws.ps1");
    let cmd_body = "@echo off\r\necho DWS CLI is blocked for Agent tasks; use the Tool Gateway. 1>&2\r\nexit /b 126\r\n";
    let ps1_body =
        "Write-Error 'DWS CLI is blocked for Agent tasks; use the Tool Gateway.'\r\nexit 126\r\n";
    if std::fs::read_to_string(&cmd).ok().as_deref() != Some(cmd_body)
        && std::fs::write(&cmd, cmd_body).is_err()
    {
        return None;
    }
    if std::fs::read_to_string(&ps1).ok().as_deref() != Some(ps1_body)
        && std::fs::write(&ps1, ps1_body).is_err()
    {
        return None;
    }
    Some(dir)
}

#[cfg(unix)]
fn ensure_guard_shim() -> Option<PathBuf> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;

    let dir = guard_dir();
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join(DWS_SHIM);
    let body = "#!/bin/sh\necho 'DWS CLI is blocked for Agent tasks; use the Tool Gateway.' >&2\nexit 126\n";
    if std::fs::read_to_string(&path).ok().as_deref() != Some(body) {
        let mut file = std::fs::OpenOptions::new()
            .mode(0o700)
            .write(true)
            .create(true)
            .truncate(true)
            .open(path)
            .ok()?;
        file.write_all(body.as_bytes()).ok()?;
    }
    Some(dir)
}

/// 运行一次守卫探针，确认直接调用 dws 会被拦截。
pub fn probe_guard() -> bool {
    let Some(dir) = ensure_guard_shim() else {
        return false;
    };
    let log = guard_log_path();
    let _ = std::fs::write(&log, "");
    let base_path = std::env::var_os("PATH").unwrap_or_default();
    let Ok(path) =
        std::env::join_paths(std::iter::once(dir).chain(std::env::split_paths(&base_path)))
    else {
        return false;
    };
    #[cfg(windows)]
    let (shell, flag) = ("cmd", "/C");
    #[cfg(unix)]
    let (shell, flag) = ("/bin/sh", "-c");
    let output = std::process::Command::new(shell)
        .args([flag, "dws --version"])
        .env("PATH", path)
        .env("TWIN_AGENT_GUARD_LOG", &log)
        .output();
    matches!(
        output,
        Ok(out) if out.status.code() == Some(126)
            && String::from_utf8_lossy(&out.stderr).contains("blocked")
    )
}

fn record_guard_event(message: &str) {
    let path = guard_log_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        use std::io::Write;
        let _ = writeln!(
            file,
            "{{\"event\":\"stream_blocked\",\"detail\":\"{}\"}}",
            message.replace('"', "'")
        );
    }
}

/// 检查命令是否直接调用了 DWS CLI。
pub fn command_invokes_dws(command: &str) -> bool {
    let lower = command.to_ascii_lowercase();
    if lower.contains("dws.exe")
        || lower.contains("dws.cmd")
        || lower.contains("dingtalk-workspace-cli")
    {
        return true;
    }
    // 绝对路径形式：C:\\tools\\dws 或 /usr/local/bin/dws
    let has_dws_path = lower.split_whitespace().any(|token| {
        let token = token.trim_matches(|c| c == '"' || c == '\'');
        token.ends_with("\\dws") || token.ends_with("/dws")
    });
    if has_dws_path {
        return true;
    }
    command
        .split(['&', '|', ';', '\n'])
        .any(segment_invokes_dws)
}

fn is_shell_command(first: &str) -> bool {
    let name = first.rsplit(['\\', '/']).next().unwrap_or(first);
    matches!(
        name,
        "powershell"
            | "powershell.exe"
            | "pwsh"
            | "pwsh.exe"
            | "cmd"
            | "cmd.exe"
            | "bash"
            | "bash.exe"
            | "sh"
            | "sh.exe"
    )
}

fn segment_invokes_dws(segment: &str) -> bool {
    let tokens: Vec<String> = segment
        .trim_start_matches(['(', ')'])
        .split_whitespace()
        .map(|token| {
            token
                .trim_matches(|c| c == '"' || c == '\'')
                .to_ascii_lowercase()
        })
        .filter(|token| !token.is_empty())
        .collect();
    let Some(first) = tokens.first() else {
        return false;
    };
    if first == "dws" || first.ends_with("\\dws") || first.ends_with("/dws") {
        return true;
    }
    // powershell -Command "dws --version" / cmd /C "dws --version"
    let is_shell = is_shell_command(first);
    is_shell
        && tokens.iter().skip(1).any(|token| {
            token == "dws"
                || token.ends_with("\\dws")
                || token.ends_with("/dws")
                || token.contains("dws.exe")
                || token.contains("dws.cmd")
        })
}

/// 判断环境变量是否属于 DWS / 钉钉凭据范围。
fn is_blocked_env_key(key: &str) -> bool {
    let upper = key.to_ascii_uppercase();
    upper.starts_with("DWS") || upper.starts_with("DINGTALK") || upper.starts_with("ALIDING")
}

/// 清理 Agent 子进程的 DWS 环境和 PATH，并把 shim 放在 PATH 最前面。
fn prepare_guard_env(cmd: &mut tokio::process::Command) {
    for (key, _) in std::env::vars() {
        if is_blocked_env_key(&key) {
            cmd.env_remove(&key);
        }
    }
    if let Some(dir) = ensure_guard_shim() {
        let log = guard_log_path();
        let _ = std::fs::File::create(&log);
        let mut entries = vec![dir.clone()];
        if let Some(path) = std::env::var_os("PATH") {
            for entry in std::env::split_paths(&path) {
                let lower = entry.to_string_lossy().to_ascii_lowercase();
                if lower.contains("dingtalk") || lower.contains("dws") {
                    continue;
                }
                entries.push(entry);
            }
        }
        if let Ok(path) = std::env::join_paths(entries) {
            cmd.env("PATH", path);
        }
        cmd.env("DWS_BIN", dir.join(DWS_SHIM));
        cmd.env("TWIN_AGENT_GUARD_LOG", log);
    }
    cmd.env("TWIN_AGENT_MODE", "1");
}

/// 终止 Codex 进程整棵树，避免 shell / dws 等子进程遗留。
async fn terminate_process_tree(child: &mut tokio::process::Child) {
    if let Some(pid) = child.id() {
        #[cfg(windows)]
        {
            let _ = tokio::process::Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .await;
        }
        #[cfg(unix)]
        {
            let _ = tokio::process::Command::new("/bin/kill")
                .args(["-KILL", "--", &format!("-{pid}")])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .await;
        }
    }
    let _ = child.kill().await;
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

    /// 逐行读取 Codex JSONL，并把原始事件实时发送给调用方。
    pub async fn run_streaming(
        &self,
        request: CodexRunRequest,
        cancel: Arc<AtomicBool>,
        event_tx: Option<tokio::sync::mpsc::UnboundedSender<Value>>,
        timeout_seconds: u64,
    ) -> Result<CodexRunResult, AgentError> {
        let args = self.build_args(&request)?;
        let mut command = tokio::process::Command::new(resolve_codex_binary());
        command
            .args(args)
            .envs(request.env.iter().cloned())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);
        prepare_guard_env(&mut command);
        #[cfg(unix)]
        command.process_group(0);
        let mut child = command
            .spawn()
            .map_err(|error| AgentError::StartFailed(error.to_string()))?;

        let stderr_task = child.stderr.take().map(|stderr| {
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr).lines();
                let mut collected = String::new();
                while let Ok(Some(line)) = reader.next_line().await {
                    collected.push_str(&line);
                    collected.push('\n');
                }
                collected
            })
        });

        let Some(stdout) = child.stdout.take() else {
            return Err(AgentError::StartFailed(
                "agent stdout unavailable".to_string(),
            ));
        };
        let mut lines = BufReader::new(stdout).lines();
        let started = Instant::now();
        let mut events = Vec::new();
        let mut thread_id = None;
        let mut final_message = None;
        let mut usage = None;

        loop {
            if cancel.load(Ordering::Relaxed) {
                terminate_process_tree(&mut child).await;
                return Err(AgentError::Canceled);
            }
            if timeout_seconds > 0 && started.elapsed() > Duration::from_secs(timeout_seconds) {
                terminate_process_tree(&mut child).await;
                return Err(AgentError::TimedOut);
            }
            let line = tokio::select! {
                line = lines.next_line() => line,
                _ = tokio::time::sleep(Duration::from_millis(250)) => continue,
            };
            match line {
                Ok(Some(line)) => {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let event: Value = serde_json::from_str(trimmed).map_err(|error| {
                        AgentError::InvalidOutput(format!("{error}: {trimmed}"))
                    })?;
                    if event.pointer("/item/type").and_then(Value::as_str)
                        == Some("command_execution")
                        && event
                            .pointer("/item/command")
                            .and_then(Value::as_str)
                            .is_some_and(command_invokes_dws)
                    {
                        let command = event
                            .pointer("/item/command")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_string();
                        terminate_process_tree(&mut child).await;
                        record_guard_event(&command);
                        return Err(AgentError::ForbiddenTool(command));
                    }
                    match event.get("type").and_then(Value::as_str) {
                        Some("thread.started") => {
                            thread_id = event
                                .get("thread_id")
                                .and_then(Value::as_str)
                                .map(ToOwned::to_owned);
                        }
                        Some("item.completed")
                            if event.pointer("/item/type").and_then(Value::as_str)
                                == Some("agent_message") =>
                        {
                            final_message = event
                                .pointer("/item/text")
                                .and_then(Value::as_str)
                                .map(ToOwned::to_owned);
                        }
                        Some("turn.completed") => {
                            usage = event.get("usage").cloned();
                        }
                        _ => {}
                    }
                    if let Some(sender) = &event_tx {
                        let _ = sender.send(event.clone());
                    }
                    events.push(event);
                }
                Ok(None) => break,
                Err(error) => {
                    terminate_process_tree(&mut child).await;
                    return Err(AgentError::InvalidOutput(error.to_string()));
                }
            }
        }

        let status = child
            .wait()
            .await
            .map_err(|error| AgentError::ProcessFailed(error.to_string()))?;
        let stderr = match stderr_task {
            Some(task) => task.await.unwrap_or_default(),
            None => String::new(),
        };
        Ok(CodexRunResult {
            exit_code: status.code().unwrap_or(-1),
            thread_id,
            final_message,
            usage,
            events,
            stderr,
        })
    }

    pub async fn run(&self, request: CodexRunRequest) -> Result<CodexRunResult, AgentError> {
        let args = self.build_args(&request)?;
        let mut command = tokio::process::Command::new(resolve_codex_binary());
        command.args(args).envs(request.env.iter().cloned());
        prepare_guard_env(&mut command);
        let output = command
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
            if event.pointer("/item/type").and_then(Value::as_str) == Some("command_execution")
                && event
                    .pointer("/item/command")
                    .and_then(Value::as_str)
                    .is_some_and(command_invokes_dws)
            {
                let command = event
                    .pointer("/item/command")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                record_guard_event(&command);
                return Err(AgentError::ForbiddenTool(command));
            }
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
            env: Vec::new(),
        };
        let args = adapter.build_args(&request).unwrap();
        assert!(args.contains(&"workspace-write".to_string()));
        assert!(args.contains(&"--ephemeral".to_string()));
        assert_eq!(args.last().map(String::as_str), Some("test"));
    }

    #[test]
    fn detects_direct_dws_commands() {
        assert!(command_invokes_dws("dws --version"));
        assert!(command_invokes_dws(
            "C:\\Users\\a\\AppData\\Roaming\\npm\\dws.cmd calendar"
        ));
        assert!(command_invokes_dws(
            "node dingtalk-workspace-cli/vendor/dws.exe"
        ));
        assert!(command_invokes_dws("& 'C:\\tools\\dws' todo list"));
        assert!(command_invokes_dws("powershell -Command \"dws --version\""));
        assert!(command_invokes_dws("cmd /C dws todo list"));
        assert!(command_invokes_dws(
            "\"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\" -Command 'dws --version'"
        ));
        assert!(!command_invokes_dws("codex --version"));
        assert!(!command_invokes_dws("rg dws docs/"));
        assert!(!command_invokes_dws("git status"));
    }

    #[test]
    fn blocks_dws_related_env_keys() {
        assert!(is_blocked_env_key("DWS_BIN"));
        assert!(is_blocked_env_key("dws_profile"));
        assert!(is_blocked_env_key("DINGTALK_TOKEN"));
        assert!(is_blocked_env_key("ALIDING_HOME"));
        assert!(!is_blocked_env_key("PATH"));
        assert!(!is_blocked_env_key("TWIN_AGENT_TOKEN"));
    }

    #[test]
    fn guard_shim_blocks_direct_dws_call() {
        assert!(probe_guard());
    }

    #[tokio::test]
    async fn prepared_agent_env_blocks_dws() {
        #[cfg(windows)]
        let mut command = tokio::process::Command::new("cmd");
        #[cfg(windows)]
        command.args(["/C", "dws --version"]);
        #[cfg(unix)]
        let mut command = tokio::process::Command::new("/bin/sh");
        #[cfg(unix)]
        command.args(["-c", "dws --version"]);
        prepare_guard_env(&mut command);
        let output = command.output().await.expect("run prepared command");
        assert_eq!(output.status.code(), Some(126));
        assert!(String::from_utf8_lossy(&output.stderr).contains("blocked"));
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
            env: Vec::new(),
        };
        assert!(adapter.build_args(&request).is_err());
    }
}

mod model;
mod noise;
mod observations;
mod persona;
mod risk_store;
mod settings;

use axum::{
    Json, Router,
    extract::{Path, Query, State, WebSocketUpgrade},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::get,
};
use chrono::{DateTime, Utc};
use clap::Parser;
use risk_store::RiskRuleStore;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};
use tower_http::cors::{AllowOrigin, CorsLayer};
use twin_agent::{CodexAdapter, CodexRunRequest, SandboxMode};
use twin_core::{DeliverableType, RiskLevel, Task, TaskState};
use twin_dws::DwsClient;
use twin_events::{EventBus, EventEnvelope};
use twin_gateway::{DingTalkGateway, SendMessageRequest};
use twin_memory::{Edge, EdgeStatus, GrafeoMemoryStore, MemoryStore, Node, NodeKind};
use twin_risk::{RiskRequest, RiskRule};
use twin_tasks::{FileTaskStore, ProposalDraft, TaskStore, TaskStoreError};

use model::{ModelConfig, ModelConfigStore};
use observations::{Observation, ObservationStore};
use persona::{
    ConversationProfile, GlobalPersona, PersonaBootstrap, PersonaBootstrapStore, PersonaStore,
};
use settings::{Settings, SettingsStore};

#[derive(Debug, Parser)]
#[command(
    name = "twin-service",
    version,
    about = "DingTalk Digital Twin local service"
)]
struct Args {
    #[arg(long, env = "TWIN_BIND", default_value = "127.0.0.1:38080")]
    bind: SocketAddr,
    #[arg(long, env = "TWIN_INSTALL_TOKEN", default_value = "dev-token")]
    token: String,
    #[arg(long, env = "DWS_BIN", default_value = "dws.exe")]
    dws_bin: String,
    #[arg(long, env = "TWIN_DATA_DIR", default_value = "data")]
    data_dir: PathBuf,
    #[arg(long, env = "TWIN_WORKSPACE_ROOT", default_value = "work/workspaces")]
    workspace_root: PathBuf,
    #[arg(long, default_value_t = false)]
    listen_im: bool,
    #[arg(long, default_value_t = false)]
    auto_propose_messages: bool,
    /// 父进程退出导致 stdin 关闭时自动停止，避免遗留孤儿服务。
    #[arg(long, default_value_t = false)]
    exit_on_stdin_close: bool,
}

#[derive(Clone)]
struct AppState {
    token: String,
    started_at: DateTime<Utc>,
    memory: Arc<GrafeoMemoryStore>,
    memory_snapshot: Arc<MemorySnapshotStore>,
    model: Arc<ModelConfigStore>,
    draft_semaphore: Arc<tokio::sync::Semaphore>,
    bootstrap_semaphore: Arc<tokio::sync::Semaphore>,
    settings: Arc<SettingsStore>,
    observations: Arc<ObservationStore>,
    persona: Arc<PersonaStore>,
    persona_bootstrap: Arc<PersonaBootstrapStore>,
    tasks: Arc<FileTaskStore>,
    risk: Arc<RiskRuleStore>,
    workspace_root: PathBuf,
    events: EventBus,
    dws: DwsClient,
    gateway: DingTalkGateway,
    codex: CodexAdapter,
}

#[derive(Debug, Serialize)]
struct ApiResponse<T: Serialize> {
    ok: bool,
    data: T,
    request_id: String,
}

#[derive(Debug, Serialize)]
struct ErrorBody {
    code: String,
    message: String,
    retryable: bool,
    details: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct ErrorResponse {
    ok: bool,
    error: ErrorBody,
    request_id: String,
}

struct ApiError {
    status: StatusCode,
    body: Box<ErrorResponse>,
}

impl ApiError {
    fn new(status: StatusCode, code: &str, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            status,
            body: Box::new(ErrorResponse {
                ok: false,
                error: ErrorBody {
                    code: code.to_string(),
                    message: message.into(),
                    retryable,
                    details: json!({}),
                },
                request_id: request_id(),
            }),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> axum::response::Response {
        (self.status, Json(*self.body)).into_response()
    }
}

#[derive(Debug, Clone, Default, Serialize, serde::Deserialize)]
struct MemorySnapshot {
    nodes: Vec<Node>,
    edges: Vec<Edge>,
    imported_at: Option<DateTime<Utc>>,
}

/// 把导入的记忆快照保存在本地，并在启动时回灌图数据库。
struct MemorySnapshotStore {
    path: PathBuf,
    snapshot: std::sync::RwLock<MemorySnapshot>,
}

impl MemorySnapshotStore {
    fn open(path: PathBuf) -> Self {
        let snapshot = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<MemorySnapshot>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            snapshot: std::sync::RwLock::new(snapshot),
        }
    }

    fn current(&self) -> MemorySnapshot {
        self.snapshot
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    fn replace(&self, nodes: Vec<Node>, edges: Vec<Edge>) -> Result<MemorySnapshot, String> {
        let snapshot = MemorySnapshot {
            nodes,
            edges,
            imported_at: Some(Utc::now()),
        };
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(&snapshot).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        if let Ok(mut guard) = self.snapshot.write() {
            *guard = snapshot.clone();
        }
        Ok(snapshot)
    }
}

fn stable_hash(value: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in value.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn text_field(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
}

fn number_field(value: &Value, key: &str) -> Option<i64> {
    value.get(key).and_then(Value::as_i64)
}

/// 从 DWS 会话列表构建基础关系图谱：我 -> 单聊联系人 / 群聊。
fn build_conversation_memory(chats: &[Value]) -> (Vec<Node>, Vec<Edge>) {
    let mut nodes = vec![Node {
        id: "person:owner".to_string(),
        kind: NodeKind::Person,
        label: "我".to_string(),
        properties: json!({ "role": "owner" }),
    }];
    let mut edges = Vec::new();

    for chat in chats {
        let Some(conversation_id) = text_field(chat, "openConversationId") else {
            continue;
        };
        let Some(name) = text_field(chat, "name") else {
            continue;
        };
        if name.trim().is_empty() {
            continue;
        }
        let conversation_type =
            text_field(chat, "conversationType").unwrap_or_else(|| "group".to_string());
        let direct = conversation_type == "direct";
        let digest = stable_hash(&conversation_id);
        let node_id = if direct {
            format!("person:{digest:016x}")
        } else {
            format!("group:{digest:016x}")
        };
        let (kind, relation) = if direct {
            (NodeKind::Person, "direct_message")
        } else {
            (NodeKind::Team, "member_of")
        };
        nodes.push(Node {
            id: node_id.clone(),
            kind,
            label: name,
            properties: json!({
                "conversation_id": conversation_id,
                "conversation_type": conversation_type,
                "group_type": text_field(chat, "groupType"),
                "member_count": number_field(chat, "memberCount"),
                "unread_point": number_field(chat, "unreadPoint"),
                "last_message_at": text_field(chat, "lastMsgCreateAt"),
                "created_at": text_field(chat, "createAt"),
                "source": "dws.chat-list",
            }),
        });
        let valid_from = text_field(chat, "createAt")
            .and_then(|value| DateTime::parse_from_rfc3339(&value).ok())
            .map(|value| value.with_timezone(&Utc));
        edges.push(Edge {
            id: format!("edge:owner:{digest:016x}"),
            from: "person:owner".to_string(),
            to: node_id,
            relation: relation.to_string(),
            valid_from,
            valid_to: None,
            confidence: 1.0,
            status: EdgeStatus::Active,
            sources: vec!["dws.chat-list".to_string()],
            properties: json!({}),
        });
    }

    (nodes, edges)
}
type ApiResult<T> = Result<Json<ApiResponse<T>>, ApiError>;

fn request_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

fn authorized(headers: &HeaderMap, expected: &str) -> bool {
    let Some(value) = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    let Some(token) = value.strip_prefix("Bearer ") else {
        return false;
    };
    constant_time_eq(token.as_bytes(), expected.as_bytes())
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in left.iter().zip(right.iter()) {
        diff |= a ^ b;
    }
    diff == 0
}

#[derive(Debug, serde::Deserialize)]
struct CreateTaskRequest {
    title: String,
    objective: String,
    requester_id: Option<String>,
    owner_id: Option<String>,
    deliverable_type: Option<DeliverableType>,
    risk_level: Option<RiskLevel>,
    metadata: Option<serde_json::Value>,
}

fn task_error(error: TaskStoreError) -> ApiError {
    match error {
        TaskStoreError::NotFound(message) => {
            ApiError::new(StatusCode::NOT_FOUND, "TASK_NOT_FOUND", message, false)
        }
        TaskStoreError::Transition(message) => {
            ApiError::new(StatusCode::CONFLICT, "TASK_STATE_INVALID", message, false)
        }
        TaskStoreError::LockPoisoned => ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "task store lock poisoned",
            false,
        ),
        TaskStoreError::Io(message) | TaskStoreError::Serialize(message) => ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "TASK_STORE_ERROR",
            message,
            false,
        ),
    }
}

#[derive(Debug, serde::Deserialize)]
struct EventQuery {
    token: Option<String>,
}

async fn ws_events(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    Query(query): Query<EventQuery>,
) -> axum::response::Response {
    if query.token.as_deref() != Some(state.token.as_str()) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    ws.on_upgrade(move |socket| handle_socket(socket, state.events.subscribe()))
}

async fn handle_socket(
    mut socket: axum::extract::ws::WebSocket,
    mut receiver: tokio::sync::broadcast::Receiver<EventEnvelope>,
) {
    let ready = EventEnvelope {
        event_type: "service.ready".to_string(),
        event_id: uuid::Uuid::new_v4().to_string(),
        occurred_at: Utc::now(),
        data: json!({ "service": "twin-service" }),
    };
    if let Ok(text) = serde_json::to_string(&ready)
        && socket
            .send(axum::extract::ws::Message::Text(text.into()))
            .await
            .is_err()
    {
        return;
    }
    loop {
        tokio::select! {
            event = receiver.recv() => {
                let event = match event {
                    Ok(event) => event,
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                };
                let Ok(text) = serde_json::to_string(&event) else { continue };
                if socket.send(axum::extract::ws::Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(axum::extract::ws::Message::Close(_))) | None => break,
                    Some(Ok(axum::extract::ws::Message::Ping(payload))) => {
                        if socket.send(axum::extract::ws::Message::Pong(payload)).await.is_err() { break; }
                    }
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
        }
    }
}

#[derive(Debug, serde::Deserialize)]
struct ExecuteTaskRequest {
    prompt: Option<String>,
    sandbox: Option<SandboxMode>,
}

async fn health() -> impl IntoResponse {
    Json(json!({
        "ok": true,
        "data": { "status": "ok" },
        "requestId": request_id()
    }))
}

async fn status(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let counts = state.memory.counts().map_err(|error| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            error.to_string(),
        )
    })?;
    let dws_status = state.dws.auth_status().await;
    let (dws_authenticated, dws_message) = match dws_status {
        Ok(value) => (
            value
                .get("authenticated")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            value
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        ),
        Err(error) => (false, error.to_string()),
    };
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({
            "service": "running",
            "mode": "developer_preview",
            "startedAt": state.started_at,
            "memory": { "backend": "grafeo", "nodes": counts.0, "edges": counts.1 },
            "model": { "configured": state.model.get().is_configured() },
            "settings": state.settings.get(),
            "dws": { "authenticated": dws_authenticated, "message": dws_message },
        }),
        request_id: request_id(),
    }))
}

async fn agents(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let codex = state.codex.clone();
    let info = tokio::task::spawn_blocking(move || codex.detect())
        .await
        .map_err(|error| {
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                error.to_string(),
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "agents": [info] }),
        request_id: request_id(),
    }))
}

async fn dws_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let version = state.dws.version().await.map_err(|error| {
        error_response(
            StatusCode::BAD_GATEWAY,
            "DWS_UNAVAILABLE",
            error.to_string(),
        )
    })?;
    let auth = state.dws.auth_status().await.map_err(|error| {
        error_response(
            StatusCode::BAD_GATEWAY,
            "DWS_UNAVAILABLE",
            error.to_string(),
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "version": version, "auth": auth }),
        request_id: request_id(),
    }))
}

async fn memory_stats(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let counts = state.memory.counts().map_err(|error| {
        error_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            error.to_string(),
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "nodes": counts.0, "edges": counts.1 }),
        request_id: request_id(),
    }))
}

fn error_response(status: StatusCode, code: &str, message: String) -> ApiError {
    ApiError::new(status, code, message, false)
}

type AtMeIds = std::sync::Arc<tokio::sync::Mutex<std::collections::HashSet<String>>>;

async fn run_event_listener(
    state: AppState,
    auto_propose_messages: bool,
    shutdown: tokio::sync::watch::Receiver<bool>,
) {
    let my_name = std::sync::Arc::new(
        state
            .dws
            .auth_status()
            .await
            .ok()
            .and_then(|value| {
                value
                    .get("user_name")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .unwrap_or_default(),
    );
    let at_me_ids: AtMeIds =
        std::sync::Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new()));
    let mut handles = Vec::new();
    for kind in ["all-direct", "all-group", "at-me"] {
        handles.push(tokio::spawn(run_listener_kind(
            state.clone(),
            kind.to_string(),
            at_me_ids.clone(),
            my_name.clone(),
            shutdown.clone(),
            auto_propose_messages,
        )));
    }
    let mut rx = shutdown.clone();
    let _ = rx.changed().await;
    for handle in handles {
        let _ = handle.await;
    }
}

async fn run_listener_kind(
    state: AppState,
    kind: String,
    at_me_ids: AtMeIds,
    my_name: std::sync::Arc<String>,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
    auto_propose: bool,
) {
    loop {
        if *shutdown.borrow() {
            break;
        }
        match run_listener_once(
            &state,
            &kind,
            &at_me_ids,
            &my_name,
            &mut shutdown,
            auto_propose,
        )
        .await
        {
            Ok(()) => break,
            Err(error) => {
                let _ = state.events.publish(
                    "dws.listener.failed",
                    json!({ "kind": kind, "error": error }),
                );
                tokio::select! {
                    _ = tokio::time::sleep(std::time::Duration::from_secs(5)) => {}
                    _ = shutdown.changed() => { break; }
                }
            }
        }
    }
}

async fn run_listener_once(
    state: &AppState,
    kind: &str,
    at_me_ids: &AtMeIds,
    my_name: &str,
    shutdown: &mut tokio::sync::watch::Receiver<bool>,
    auto_propose: bool,
) -> Result<(), String> {
    let mut child = tokio::process::Command::new(state.dws.binary())
        .args(["event", "+listen-im", "--kind", kind, "-f", "json"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| error.to_string())?;

    let subscribe_id = std::sync::Arc::new(tokio::sync::Mutex::new(None::<String>));
    let stderr_task = if let Some(stderr) = child.stderr.take() {
        let subscribe_id = subscribe_id.clone();
        Some(tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(raw) = line.split("subscribe_id=").nth(1)
                    && let Some(id) = raw.split_whitespace().next()
                {
                    *subscribe_id.lock().await = Some(id.to_string());
                }
            }
        }))
    } else {
        None
    };

    let Some(stdout) = child.stdout.take() else {
        return Err("listener stdout unavailable".to_string());
    };
    let mut lines = BufReader::new(stdout).lines();
    let mut clean = false;
    loop {
        tokio::select! {
            line = lines.next_line() => {
                match line {
                    Ok(Some(line)) => {
                        handle_inbound_event(state, kind, at_me_ids, my_name, &line, auto_propose).await;
                    }
                    Ok(None) => break,
                    Err(error) => return Err(error.to_string()),
                }
            }
            changed = shutdown.changed() => {
                if changed.is_ok() && *shutdown.borrow() {
                    clean = true;
                    break;
                }
            }
        }
    }

    let _ = child.kill().await;
    let _ = child.wait().await;
    if let Some(id) = subscribe_id.lock().await.clone() {
        let _ = state.dws.stop_event(&id).await;
    }
    if let Some(task) = stderr_task {
        task.abort();
    }
    if clean {
        Ok(())
    } else {
        Err(format!("{kind} listener exited unexpectedly"))
    }
}

fn extract_media_id(content: &str) -> Option<String> {
    let after = content.split("mediaId=").nth(1)?;
    let value = after
        .split(|character: char| character == ')' || character == ']' || character.is_whitespace())
        .next()?
        .trim();
    if value.is_empty() {
        None
    } else {
        Some(value.to_string())
    }
}

fn write_outbox_file(
    root: &std::path::Path,
    prefix: &str,
    extension: &str,
    content: &str,
) -> Result<String, String> {
    let dir = root.join("work").join("outbox");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let name = format!("{prefix}-{}.{extension}", uuid::Uuid::new_v4());
    std::fs::write(dir.join(&name), content).map_err(|error| error.to_string())?;
    Ok(format!("work/outbox/{name}"))
}
fn media_dir_path(state: &AppState) -> std::path::PathBuf {
    let configured = state.settings.get().media_dir;
    let path = std::path::PathBuf::from(&configured);
    if path.is_absolute() {
        path
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| std::path::PathBuf::from("."))
            .join(path)
    }
}

fn media_kind(file: &str) -> &'static str {
    let lower = file.to_lowercase();
    if [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"]
        .iter()
        .any(|extension| lower.ends_with(extension))
    {
        "image"
    } else if [".mp4", ".mov", ".webm", ".m4v"]
        .iter()
        .any(|extension| lower.ends_with(extension))
    {
        "video"
    } else if [".mp3", ".wav", ".amr", ".m4a"]
        .iter()
        .any(|extension| lower.ends_with(extension))
    {
        "audio"
    } else {
        "file"
    }
}

fn mime_for(file: &str) -> &'static str {
    let lower = file.to_lowercase();
    if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".pdf") {
        "application/pdf"
    } else {
        "application/octet-stream"
    }
}

fn spawn_group_triage(state: AppState, observation: Observation, my_name: String) {
    tokio::spawn(async move {
        if !state.model.get().is_configured() {
            return;
        }
        let _permit = state.draft_semaphore.acquire().await;
        let config = state.model.get();
        let system = "你是群聊分诊器。判断一条群消息是否需要主人本人回复。只输出一行：needs_reply|原因 或 related|原因 或 ignore|原因。needs_reply 表示明确需要本人回应；related 表示相关但不需要回复；ignore 表示无关。";
        let user = format!(
            "我是 {my_name}。群：{}。发送人：{}。消息：{}",
            observation.conversation_name, observation.sender, observation.content
        );
        let Ok(answer) = model::complete(&config, system, &user).await else {
            return;
        };
        let label = answer.split('|').next().unwrap_or("").trim().to_lowercase();
        let reason = answer.split('|').nth(1).unwrap_or("").trim().to_string();
        let status = if label.contains("needs_reply") {
            "needs_reply"
        } else if label.contains("related") {
            "related"
        } else {
            "ignore"
        };
        let _ = state
            .observations
            .set_analysis(&observation.id, status, &reason);
        if status == "needs_reply" {
            let risk = state.risk.evaluate(&RiskRequest {
                content: observation.content.clone(),
                action_type: "message_reply".to_string(),
                recipient_kind: Some("group".to_string()),
            });
            let task = propose_or_merge(
                &state,
                &IncomingMessage {
                    sender: &observation.sender,
                    content: &observation.content,
                    requester: &observation.sender_open_dingtalk_id,
                    conversation_id: &observation.conversation_id,
                    message_id: &observation.message_id,
                    create_time: &observation.create_time,
                    conversation_type: "group",
                    conversation_name: &observation.conversation_name,
                },
                &risk,
            )
            .await;
            if let Some(task) = task {
                let _ = state.events.publish(
                    "group.message.promoted",
                    serde_json::to_value(&task).unwrap_or_default(),
                );
            }
        }
    });
}
fn spawn_media_download(
    state: AppState,
    task_id: String,
    resource_id: String,
    message_id: String,
    conversation_id: String,
) {
    tokio::spawn(async move {
        let dir = media_dir_path(&state);
        if let Err(error) = std::fs::create_dir_all(&dir) {
            let _ = state.events.publish(
                "task.media.failed",
                json!({ "taskId": task_id, "error": error.to_string() }),
            );
            return;
        }
        match state
            .dws
            .download_media(&resource_id, &message_id, &conversation_id, &dir)
            .await
        {
            Ok(value) => {
                let local = value
                    .get("localPath")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                if local.is_empty() {
                    return;
                }
                let size = value.get("sizeBytes").and_then(Value::as_u64).unwrap_or(0);
                if let Ok(task) = state.tasks.get(&task_id) {
                    let mut metadata = task.metadata.clone();
                    metadata["media_path"] = json!(local);
                    metadata["media_size"] = json!(size);
                    metadata["media_type"] = json!(media_kind(&local));
                    if let Value::Object(map) = &mut metadata {
                        map.remove("media_error");
                    }
                    if let Ok(task) = state.tasks.update_metadata(&task_id, metadata) {
                        let _ = state.events.publish(
                            "task.media.ready",
                            serde_json::to_value(&task).unwrap_or_default(),
                        );
                    }
                }
            }
            Err(error) => {
                if let Ok(task) = state.tasks.get(&task_id) {
                    let mut metadata = task.metadata.clone();
                    metadata["media_error"] = json!(error.to_string());
                    let _ = state.tasks.update_metadata(&task_id, metadata);
                }
                let _ = state.events.publish(
                    "task.media.failed",
                    json!({ "taskId": task_id, "error": error.to_string() }),
                );
            }
        }
    });
}
fn conversation_name(state: &AppState, conversation_id: &str) -> String {
    state
        .memory_snapshot
        .current()
        .nodes
        .iter()
        .find(|node| {
            node.properties
                .get("conversation_id")
                .and_then(Value::as_str)
                == Some(conversation_id)
        })
        .map(|node| node.label.clone())
        .unwrap_or_else(|| "群聊".to_string())
}

struct IncomingMessage<'a> {
    sender: &'a str,
    content: &'a str,
    requester: &'a str,
    conversation_id: &'a str,
    message_id: &'a str,
    create_time: &'a str,
    conversation_type: &'a str,
    conversation_name: &'a str,
}

async fn propose_or_merge(
    state: &AppState,
    incoming: &IncomingMessage<'_>,
    risk: &twin_risk::RiskDecision,
) -> Option<Task> {
    let sender = incoming.sender;
    let content = incoming.content;
    let requester = incoming.requester;
    let conversation_id = incoming.conversation_id;
    let message_id = incoming.message_id;
    let create_time = incoming.create_time;
    let conversation_type = incoming.conversation_type;
    let conversation_name = incoming.conversation_name;
    let existing = state.tasks.list().unwrap_or_default();
    let duplicate = existing.iter().any(|task| {
        task.metadata.get("message_id").and_then(Value::as_str) == Some(message_id)
            || task
                .metadata
                .get("message_ids")
                .and_then(Value::as_array)
                .map(|ids| ids.iter().any(|id| id.as_str() == Some(message_id)))
                .unwrap_or(false)
    });
    if duplicate {
        return None;
    }
    let open_task = existing
        .iter()
        .find(|task| {
            matches!(
                task.state,
                TaskState::AwaitingOwner | TaskState::Queued | TaskState::Running
            ) && task.metadata.get("conversation_id").and_then(Value::as_str)
                == Some(conversation_id)
        })
        .cloned();

    if let Some(task) = open_task {
        let mut metadata = task.metadata.clone();
        let mut ids = metadata
            .get("message_ids")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        ids.push(json!(message_id));
        if ids.len() > 20 {
            let start = ids.len() - 20;
            ids.drain(0..start);
        }
        let count = metadata
            .get("message_count")
            .and_then(Value::as_i64)
            .unwrap_or(0)
            + 1;
        metadata["message_ids"] = json!(ids);
        metadata["message_id"] = json!(message_id);
        metadata["message_count"] = json!(count);
        metadata["last_message"] = json!(content);
        metadata["last_message_time"] = json!(create_time);
        metadata["risk"] = serde_json::to_value(risk).unwrap_or_default();
        metadata["draft_status"] = json!("pending");
        if let Value::Object(map) = &mut metadata {
            map.remove("draft");
            map.remove("draft_error");
        }
        if let Ok(task) = state.tasks.update_metadata(&task.task_id, metadata) {
            let _ = state.events.publish(
                "task.updated",
                serde_json::to_value(&task).unwrap_or_default(),
            );
            spawn_auto_draft(state.clone(), task.task_id.clone());
            return Some(task);
        }
        return None;
    }

    let title = if conversation_type == "group" {
        format!("{conversation_name} · {sender}")
    } else {
        format!("处理来自 {sender} 的消息")
    };
    let proposal = ProposalDraft::new(
        title,
        content.to_string(),
        DeliverableType::MessageDraft,
        risk.level.clone(),
        requester.to_string(),
        "owner".to_string(),
    )
    .with_metadata(json!({
        "source": "dingtalk",
        "conversation_type": conversation_type,
        "conversation_name": conversation_name,
        "sender": sender,
        "sender_open_dingtalk_id": requester,
        "conversation_id": conversation_id,
        "message_id": message_id,
        "message_ids": [message_id],
        "message_count": 1,
        "last_message": content,
        "last_message_time": create_time,
        "create_time": create_time,
        "draft_status": "pending",
        "risk": risk
    }));
    match state.tasks.create_proposal(proposal) {
        Ok(task) => {
            let _ = state.events.publish(
                "task.proposal.created",
                serde_json::to_value(&task).unwrap_or_default(),
            );
            spawn_auto_draft(state.clone(), task.task_id.clone());
            Some(task)
        }
        Err(_) => None,
    }
}

async fn handle_inbound_event(
    state: &AppState,
    kind: &str,
    at_me_ids: &AtMeIds,
    my_name: &str,
    line: &str,
    auto_propose: bool,
) {
    let Ok(event) = serde_json::from_str::<Value>(line) else {
        return;
    };
    let _ = state.events.publish(
        "dws.message.received",
        json!({ "kind": kind, "event": event }),
    );
    if !auto_propose {
        return;
    }
    let sender = event
        .get("sender")
        .and_then(Value::as_str)
        .unwrap_or("未知联系人");
    let content = event.get("content").and_then(Value::as_str).unwrap_or("");
    let requester = event
        .get("sender_open_dingtalk_id")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    let conversation_id = event
        .get("conversation_id")
        .and_then(Value::as_str)
        .unwrap_or("");
    let message_id = event
        .get("message_id")
        .and_then(Value::as_str)
        .unwrap_or("");
    let create_time = event
        .get("create_time")
        .and_then(Value::as_str)
        .unwrap_or("");

    if conversation_id.is_empty() || message_id.is_empty() {
        return;
    }
    let settings = state.settings.get();
    if let Some(reason) = noise::noise_reason(&event, my_name, &settings.noise_keywords) {
        let _ = state.events.publish(
            "dws.message.filtered",
            json!({
                "message_id": message_id,
                "sender": sender,
                "reason": reason,
            }),
        );
        return;
    }

    if kind == "at-me" {
        let mut ids = at_me_ids.lock().await;
        if ids.len() > 5000 {
            ids.clear();
        }
        ids.insert(message_id.to_string());
    }

    let risk = state.risk.evaluate(&RiskRequest {
        content: content.to_string(),
        action_type: "message_reply".to_string(),
        recipient_kind: Some(
            if kind == "all-direct" {
                "direct"
            } else {
                "group"
            }
            .to_string(),
        ),
    });

    if kind == "all-direct" {
        let task = propose_or_merge(
            state,
            &IncomingMessage {
                sender,
                content,
                requester,
                conversation_id,
                message_id,
                create_time,
                conversation_type: "direct",
                conversation_name: "",
            },
            &risk,
        )
        .await;
        if let (Some(task), Some(media_id)) = (task, extract_media_id(content)) {
            spawn_media_download(
                state.clone(),
                task.task_id.clone(),
                media_id,
                message_id.to_string(),
                conversation_id.to_string(),
            );
        }
        return;
    }

    let at_me = kind == "at-me" || at_me_ids.lock().await.contains(message_id);
    let conversation = conversation_name(state, conversation_id);
    if at_me || settings.group_mode == "all" {
        state
            .observations
            .promote_by_message(conversation_id, message_id);
        let task = propose_or_merge(
            state,
            &IncomingMessage {
                sender,
                content,
                requester,
                conversation_id,
                message_id,
                create_time,
                conversation_type: "group",
                conversation_name: &conversation,
            },
            &risk,
        )
        .await;
        if let (Some(task), Some(media_id)) = (task, extract_media_id(content)) {
            spawn_media_download(
                state.clone(),
                task.task_id.clone(),
                media_id,
                message_id.to_string(),
                conversation_id.to_string(),
            );
        }
        return;
    }

    if state.observations.has_message(conversation_id, message_id) {
        return;
    }
    let (status, reason) = observations::triage(content, my_name);
    if status == "ignore" {
        return;
    }
    let observation = observations::Observation {
        id: uuid::Uuid::new_v4().to_string(),
        conversation_id: conversation_id.to_string(),
        conversation_name: conversation,
        message_id: message_id.to_string(),
        sender: sender.to_string(),
        sender_open_dingtalk_id: requester.to_string(),
        content: content.to_string(),
        create_time: create_time.to_string(),
        status: status.to_string(),
        reason,
        created_at: Utc::now(),
    };
    if let Ok(observation) = state.observations.add(observation) {
        let _ = state.events.publish(
            "group.message.observed",
            serde_json::to_value(&observation).unwrap_or_default(),
        );
        if observation.status == "candidate" {
            spawn_group_triage(state.clone(), observation, my_name.to_string());
        }
    }
}
async fn send_dingtalk_message(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<SendMessageRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    match state.gateway.send_message(request).await {
        Ok(result) => {
            let _ = state.events.publish(
                "message.sent",
                serde_json::to_value(&result).unwrap_or_default(),
            );
            Ok(Json(ApiResponse {
                ok: true,
                data: serde_json::to_value(result).unwrap_or_default(),
                request_id: request_id(),
            }))
        }
        Err(error) => Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "DINGTALK_GATEWAY_ERROR",
            error.to_string(),
            false,
        )),
    }
}

#[derive(Debug, serde::Deserialize)]
struct ReplyTaskRequest {
    content: String,
    idempotency_key: Option<String>,
}

async fn evaluate_risk(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RiskRequest>,
) -> ApiResult<twin_risk::RiskDecision> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let decision = state.risk.evaluate(&request);
    Ok(Json(ApiResponse {
        ok: true,
        data: decision,
        request_id: request_id(),
    }))
}

async fn list_tasks(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Vec<Task>> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let tasks = state.tasks.list().map_err(task_error)?;
    Ok(Json(ApiResponse {
        ok: true,
        data: tasks,
        request_id: request_id(),
    }))
}

async fn create_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<CreateTaskRequest>,
) -> ApiResult<Task> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let draft = ProposalDraft::new(
        request.title,
        request.objective,
        request
            .deliverable_type
            .unwrap_or(DeliverableType::MessageDraft),
        request.risk_level.unwrap_or(RiskLevel::L1),
        request
            .requester_id
            .unwrap_or_else(|| "colleague".to_string()),
        request.owner_id.unwrap_or_else(|| "owner".to_string()),
    )
    .with_metadata(request.metadata.unwrap_or_else(|| json!({})));
    let task = state.tasks.create_proposal(draft).map_err(task_error)?;
    let _ = state.events.publish(
        "task.proposal.created",
        serde_json::to_value(&task).unwrap_or_default(),
    );
    Ok(Json(ApiResponse {
        ok: true,
        data: task,
        request_id: request_id(),
    }))
}

async fn reply_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    Json(request): Json<ReplyTaskRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let mut task = state.tasks.get(&task_id).map_err(task_error)?;
    let target = task
        .metadata
        .get("sender_open_dingtalk_id")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string();
    let conversation_id = task
        .metadata
        .get("conversation_id")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string();
    let message_id = task
        .metadata
        .get("message_id")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string();
    let is_group = task
        .metadata
        .get("conversation_type")
        .and_then(|value| value.as_str())
        == Some("group");
    if conversation_id.is_empty() || message_id.is_empty() || (!is_group && target.is_empty()) {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "TASK_CONTEXT_MISSING",
            "task does not contain DingTalk reply context",
            false,
        ));
    }
    // 主人在任务详情里点“发送并回读”，这个动作本身就是确认：
    // 待确认任务先进入排队，再进入执行。
    if task.state == TaskState::AwaitingOwner {
        task = state
            .tasks
            .transition(&task_id, TaskState::Queued)
            .map_err(task_error)?;
        let _ = state.events.publish(
            "task.state.changed",
            serde_json::to_value(&task).unwrap_or_default(),
        );
    }
    if task.state != TaskState::Queued {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "TASK_STATE_INVALID",
            format!("task is not replyable from state {:?}", task.state),
            false,
        ));
    }

    // 状态确认可发送后，才修改已读，避免失败时留下副作用。
    state
        .gateway
        .mark_read(&conversation_id, &message_id)
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "MARK_READ_FAILED",
                error.to_string(),
                false,
            )
        })?;
    let running = state
        .tasks
        .transition(&task_id, TaskState::Running)
        .map_err(task_error)?;
    let _ = state.events.publish(
        "task.state.changed",
        serde_json::to_value(&running).unwrap_or_default(),
    );
    let idempotency_key = request
        .idempotency_key
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let sent_content = request.content.clone();
    match state
        .gateway
        .send_message(SendMessageRequest {
            // 群消息必须回到原群会话，不能按发送人 ID 落到单聊。
            conversation_id: is_group.then(|| conversation_id.clone()),
            target_open_dingtalk_id: target.clone(),
            content: request.content,
            idempotency_key,
        })
        .await
    {
        Ok(result) => {
            let auto_verify = state.settings.get().auto_verify_low_risk
                && matches!(task.risk_level, RiskLevel::L0 | RiskLevel::L1);
            let mut task = state
                .tasks
                .transition(&task_id, TaskState::AwaitingReview)
                .map_err(task_error)?;
            let mut metadata = task.metadata.clone();
            metadata["reply_target"] = json!(if is_group { "group" } else { "direct" });
            metadata["sent_content"] = json!(sent_content);
            metadata["sent_at"] = json!(Utc::now());
            if let Ok(updated) = state.tasks.update_metadata(&task_id, metadata) {
                task = updated;
            }
            if auto_verify {
                task = state
                    .tasks
                    .transition(&task_id, TaskState::Completed)
                    .map_err(task_error)?;
                let mut metadata = task.metadata.clone();
                metadata["auto_verified"] = json!(true);
                metadata["auto_verified_at"] = json!(Utc::now());
                if let Ok(updated) = state.tasks.update_metadata(&task_id, metadata) {
                    task = updated;
                }
                let _ = state.events.publish(
                    "task.auto.verified",
                    serde_json::to_value(&task).unwrap_or_default(),
                );
            }
            let _ = state.events.publish(
                "message.sent",
                serde_json::to_value(&result).unwrap_or_default(),
            );
            let _ = state.events.publish(
                "task.state.changed",
                serde_json::to_value(&task).unwrap_or_default(),
            );
            Ok(Json(ApiResponse {
                ok: true,
                data: json!({
                    "outcome": if auto_verify { "completed" } else { "awaiting_review" },
                    "autoVerified": auto_verify,
                    "task": task,
                    "message": result
                }),
                request_id: request_id(),
            }))
        }
        Err(error) => {
            let task = state
                .tasks
                .transition(&task_id, TaskState::Failed)
                .map_err(task_error)?;
            let _ = state.events.publish(
                "task.agent.failed",
                json!({ "taskId": task_id, "error": error.to_string() }),
            );
            Ok(Json(ApiResponse {
                ok: true,
                data: json!({ "outcome": "failed", "task": task, "error": error.to_string() }),
                request_id: request_id(),
            }))
        }
    }
}

async fn execute_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    Json(request): Json<ExecuteTaskRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    state.tasks.get(&task_id).map_err(task_error)?;
    let sandbox = request.sandbox.unwrap_or(SandboxMode::ReadOnly);
    if sandbox == SandboxMode::DangerFullAccess {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "FULL_ACCESS_REQUIRED",
            "full access requires an explicit elevated grant",
            false,
        ));
    }
    std::fs::create_dir_all(&state.workspace_root).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "WORKSPACE_ERROR",
            error.to_string(),
            false,
        )
    })?;
    let workspace = state.workspace_root.join(&task_id);
    std::fs::create_dir_all(&workspace).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "WORKSPACE_ERROR",
            error.to_string(),
            false,
        )
    })?;
    let running = state
        .tasks
        .transition(&task_id, TaskState::Running)
        .map_err(task_error)?;
    let _ = state.events.publish(
        "task.agent.started",
        json!({ "taskId": task_id, "agent": "codex" }),
    );
    let prompt = request.prompt.unwrap_or_else(|| {
        format!(
            "执行任务：{}\n目标：{}\n请完成目标，并输出交付摘要。",
            running.title, running.objective
        )
    });
    let result = state
        .codex
        .run(CodexRunRequest {
            workspace,
            prompt,
            sandbox,
            model: None,
            output_schema: None,
            output_last_message: None,
            ephemeral: true,
        })
        .await;
    match result {
        Ok(result) if result.exit_code == 0 => {
            let task = state
                .tasks
                .transition(&task_id, TaskState::AwaitingReview)
                .map_err(task_error)?;
            let _ = state.events.publish(
                "task.agent.completed",
                json!({ "taskId": task_id, "agent": "codex", "exitCode": 0 }),
            );
            Ok(Json(ApiResponse {
                ok: true,
                data: json!({ "outcome": "awaiting_review", "task": task, "agent": result }),
                request_id: request_id(),
            }))
        }
        Ok(result) => {
            let task = state
                .tasks
                .transition(&task_id, TaskState::Failed)
                .map_err(task_error)?;
            let _ = state.events.publish(
                "task.agent.failed",
                json!({ "taskId": task_id, "agent": "codex", "exitCode": result.exit_code }),
            );
            Ok(Json(ApiResponse {
                ok: true,
                data: json!({ "outcome": "failed", "task": task, "agent": result }),
                request_id: request_id(),
            }))
        }
        Err(error) => {
            let task = state
                .tasks
                .transition(&task_id, TaskState::Failed)
                .map_err(task_error)?;
            let _ = state.events.publish(
                "task.agent.failed",
                json!({ "taskId": task_id, "agent": "codex", "error": error.to_string() }),
            );
            Ok(Json(ApiResponse {
                ok: true,
                data: json!({ "outcome": "failed", "task": task, "error": error.to_string() }),
                request_id: request_id(),
            }))
        }
    }
}

async fn get_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let task = state.tasks.get(&task_id).map_err(task_error)?;
    Ok(Json(ApiResponse {
        ok: true,
        data: task,
        request_id: request_id(),
    }))
}

async fn transition_task(
    state: AppState,
    headers: HeaderMap,
    task_id: String,
    next: TaskState,
) -> ApiResult<Task> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let task = state.tasks.transition(&task_id, next).map_err(task_error)?;
    Ok(Json(ApiResponse {
        ok: true,
        data: task,
        request_id: request_id(),
    }))
}

async fn approve_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    transition_task(state, headers, task_id, TaskState::Queued).await
}

async fn start_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    transition_task(state, headers, task_id, TaskState::Running).await
}

async fn submit_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    transition_task(state, headers, task_id, TaskState::AwaitingReview).await
}

async fn verify_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    transition_task(state, headers, task_id, TaskState::Completed).await
}

async fn reject_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    transition_task(state, headers, task_id, TaskState::Canceled).await
}

async fn reopen_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    transition_task(state, headers, task_id, TaskState::AwaitingReview).await
}
async fn cancel_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<Task> {
    transition_task(state, headers, task_id, TaskState::Canceled).await
}

fn cors_layer() -> CorsLayer {
    let origins = [
        "http://localhost:5173".parse().expect("valid origin"),
        "http://127.0.0.1:5173".parse().expect("valid origin"),
        "tauri://localhost".parse().expect("valid origin"),
        "http://tauri.localhost".parse().expect("valid origin"),
        "https://tauri.localhost".parse().expect("valid origin"),
    ];
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([
            axum::http::Method::GET,
            axum::http::Method::POST,
            axum::http::Method::PUT,
            axum::http::Method::DELETE,
            axum::http::Method::OPTIONS,
        ])
        .allow_headers([
            axum::http::header::AUTHORIZATION,
            axum::http::header::CONTENT_TYPE,
        ])
}

async fn memory_graph(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<MemorySnapshot> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    Ok(Json(ApiResponse {
        ok: true,
        data: state.memory_snapshot.current(),
        request_id: request_id(),
    }))
}

async fn initialize_memory(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let raw = state.dws.list_conversations().await.map_err(|error| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "DWS_UNAVAILABLE",
            error.to_string(),
            true,
        )
    })?;
    let chats = raw
        .get("chats")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if chats.is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "DWS_EMPTY_RESULT",
            "DWS 没有返回任何会话".to_string(),
            true,
        ));
    }
    let (nodes, edges) = build_conversation_memory(&chats);
    for node in &nodes {
        state.memory.upsert_node(node.clone()).map_err(|error| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "MEMORY_WRITE_FAILED",
                error.to_string(),
                false,
            )
        })?;
    }
    for edge in &edges {
        state.memory.upsert_edge(edge.clone()).map_err(|error| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "MEMORY_WRITE_FAILED",
                error.to_string(),
                false,
            )
        })?;
    }
    let snapshot = state
        .memory_snapshot
        .replace(nodes, edges)
        .map_err(|error| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "MEMORY_SAVE_FAILED",
                error,
                false,
            )
        })?;
    let people = snapshot
        .nodes
        .iter()
        .filter(|node| node.kind == NodeKind::Person)
        .count();
    let groups = snapshot
        .nodes
        .iter()
        .filter(|node| node.kind == NodeKind::Team)
        .count();
    let _ = state.events.publish(
        "memory.imported",
        json!({
            "nodes": snapshot.nodes.len(),
            "edges": snapshot.edges.len(),
            "people": people,
            "groups": groups,
        }),
    );
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({
            "nodes": snapshot.nodes.len(),
            "edges": snapshot.edges.len(),
            "people": people,
            "groups": groups,
            "importedAt": snapshot.imported_at,
        }),
        request_id: request_id(),
    }))
}
async fn get_model_config(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    Ok(Json(ApiResponse {
        ok: true,
        data: state.model.get().masked(),
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct UpdateModelRequest {
    base_url: String,
    model: String,
    api_key: Option<String>,
    context_window: Option<u32>,
    reasoning: Option<String>,
}

async fn update_model_config(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<UpdateModelRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let existing = state.model.get();
    let api_key = match request.api_key {
        Some(value) if !value.trim().is_empty() && !value.contains("••••") => value,
        _ => existing.api_key,
    };
    let config = ModelConfig {
        base_url: request.base_url.trim().to_string(),
        api_key,
        model: request.model.trim().to_string(),
        context_window: request.context_window.unwrap_or(256_000),
        reasoning: request.reasoning.unwrap_or_else(|| "high".to_string()),
    };
    let saved = state.model.set(config).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "MODEL_SAVE_FAILED",
            error,
            false,
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: saved.masked(),
        request_id: request_id(),
    }))
}

async fn test_model_connection(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let config = state.model.get();
    match model::list_models(&config).await {
        Ok(models) => Ok(Json(ApiResponse {
            ok: true,
            data: json!({ "connected": true, "models": models.len() }),
            request_id: request_id(),
        })),
        Err(error) => Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "MODEL_CONNECTION_FAILED",
            error,
            true,
        )),
    }
}

async fn list_model_catalog(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let config = state.model.get();
    let models = model::list_models(&config).await.map_err(|error| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "MODEL_CONNECTION_FAILED",
            error,
            true,
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "models": models }),
        request_id: request_id(),
    }))
}
fn build_draft_prompt(
    task: &Task,
    messages: &[Value],
    my_name: &str,
    persona: &GlobalPersona,
    profile: Option<&ConversationProfile>,
) -> (String, String, usize, String) {
    let mut ordered: Vec<&Value> = messages.iter().collect();
    ordered.reverse();

    let mut transcript = String::new();
    let mut style_samples: Vec<String> = Vec::new();
    let is_group = task
        .metadata
        .get("conversation_type")
        .and_then(Value::as_str)
        == Some("group");
    // 群聊里第一个非本人发言不一定是提问人，优先使用任务记录的触发人。
    let mut target = task
        .metadata
        .get("sender")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();

    for message in ordered {
        let sender = message.get("sender").and_then(Value::as_str).unwrap_or("");
        let text = message
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if text.is_empty() {
            continue;
        }
        if sender != my_name && target.is_empty() {
            target = sender.to_string();
        }
        if sender == my_name && style_samples.len() < 8 {
            style_samples.push(text.to_string());
        }
        transcript.push_str(&format!("{sender}：{text}\n"));
    }

    if target.is_empty() {
        target = if task.title.trim().is_empty() {
            "对方".to_string()
        } else {
            task.title.clone()
        };
    }
    let style = if style_samples.is_empty() {
        "（暂无历史语气样本）".to_string()
    } else {
        style_samples
            .iter()
            .map(|sample| format!("- {sample}"))
            .collect::<Vec<_>>()
            .join("\n")
    };

    let global_tone = if persona.tone.trim().is_empty() {
        "自然、简洁，先给结论再补一句背景"
    } else {
        persona.tone.trim()
    };
    let principles = if persona.principles.trim().is_empty() {
        "务实、直接、对结果负责"
    } else {
        persona.principles.trim()
    };
    let boundaries = if persona.boundaries.trim().is_empty() {
        "不承诺时间、价格、金额和合同条款；不替本人做决定"
    } else {
        persona.boundaries.trim()
    };
    let signature = if persona.signature.trim().is_empty() {
        "（无固定口头禅）"
    } else {
        persona.signature.trim()
    };
    let relationship = profile
        .map(|value| value.relationship.trim())
        .filter(|value| !value.is_empty())
        .unwrap_or("同事");
    let conversation_tone = profile
        .map(|value| value.tone.trim())
        .filter(|value| !value.is_empty())
        .unwrap_or(global_tone);
    let notes = profile
        .map(|value| value.notes.trim())
        .filter(|value| !value.is_empty())
        .unwrap_or("（暂无会话备注）");

    let trigger_message = task
        .metadata
        .get("last_message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let group_rule = if is_group {
        format!(
            "当前是群聊，回复会发回原群。回复对象是 {target}，不要误称其他群成员。\n\
触发消息：{trigger_message}\n\
只针对触发消息回复；不要主动欢迎、称呼或评价聊天记录中出现的其他成员。\n"
        )
    } else if !trigger_message.is_empty() {
        format!("触发消息：{trigger_message}\n只针对这条消息回复。\n")
    } else {
        String::new()
    };
    let system = format!(
        "你是 {my_name} 的数字分身，代替本人在钉钉上回复消息。\n\
{group_rule}全局人设：\n\
- 语气基线：{global_tone}\n\
- 原则：{principles}\n\
- 边界：{boundaries}\n\
- 常用表达：{signature}\n\
当前会话画像（优先于全局）：\n\
- 关系：{relationship}\n\
- 语气：{conversation_tone}\n\
- 备注：{notes}\n\
规则：\n\
1. 只输出回复正文，不要解释、前缀或引号。\n\
2. 永远以本人身份说话，不要承认自己是 AI。\n\
3. 不承诺具体时间、价格、金额或合同条款；遇到这类内容，回复“我看一下，稍后回你”。\n\
4. 不替本人做决定。\n\
5. 语气自然、简洁，先给结论，再补一句背景。\n\
回复对象：{target}\n\
本人最近说过的话（模仿语气，不要照抄）：\n{style}"
    );
    let user =
        format!("最近对话（从旧到新）：\n{transcript}\n请生成一条现在要发送给 {target} 的回复。");

    (system, user, style_samples.len(), target)
}

struct DraftOutcome {
    draft: String,
    model: String,
    context_messages: usize,
    style_samples: usize,
    target: String,
}

async fn generate_draft_for_task(state: &AppState, task_id: &str) -> Result<DraftOutcome, String> {
    let config = state.model.get();
    if !config.is_configured() {
        return Err("模型未配置".to_string());
    }
    let task = state
        .tasks
        .get(task_id)
        .map_err(|error| error.to_string())?;
    let conversation_id = task
        .metadata
        .get("conversation_id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if conversation_id.is_empty() {
        return Err("任务缺少会话上下文".to_string());
    }
    let context_window = config.context_window.max(128_000);
    let history_limit = if context_window >= 1_000_000 {
        200
    } else if context_window >= 512_000 {
        120
    } else if context_window >= 256_000 {
        80
    } else {
        50
    };
    let is_group = task
        .metadata
        .get("conversation_type")
        .and_then(Value::as_str)
        == Some("group");
    // 群聊历史噪音多，只保留最近 30 条，突出当前触发消息。
    let history_limit = if is_group {
        history_limit.min(30)
    } else {
        history_limit
    };
    let history = state
        .dws
        .list_messages(&conversation_id, history_limit)
        .await
        .map_err(|error| error.to_string())?;
    let messages = history
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let auth = state.dws.auth_status().await.unwrap_or(Value::Null);
    let my_name = auth
        .get("user_name")
        .and_then(Value::as_str)
        .unwrap_or("我")
        .to_string();
    let persona = state.persona.global();
    let profile = state.persona.conversation(&conversation_id);
    let (system, user, style_samples, target) =
        build_draft_prompt(&task, &messages, &my_name, &persona, profile.as_ref());
    let draft = model::complete(&config, &system, &user).await?;
    Ok(DraftOutcome {
        draft,
        model: config.model,
        context_messages: messages.len(),
        style_samples,
        target,
    })
}

fn set_draft_status(
    state: &AppState,
    task_id: &str,
    status: &str,
    error: Option<&str>,
) -> Option<Task> {
    let task = state.tasks.get(task_id).ok()?;
    let mut metadata = task.metadata.clone();
    metadata["draft_status"] = json!(status);
    if let Some(error) = error {
        metadata["draft_error"] = json!(error);
    }
    state.tasks.update_metadata(task_id, metadata).ok()
}

/// 后台自动生成草稿，完成后把草稿写回任务元数据。
fn spawn_auto_draft(state: AppState, task_id: String) {
    tokio::spawn(async move {
        if !state.model.get().is_configured() {
            if let Some(task) = set_draft_status(&state, &task_id, "skipped", Some("模型未配置"))
            {
                let _ = state.events.publish(
                    "task.updated",
                    serde_json::to_value(&task).unwrap_or_default(),
                );
            }
            return;
        }
        let _permit = state.draft_semaphore.acquire().await;
        if let Some(task) = set_draft_status(&state, &task_id, "generating", None) {
            let _ = state.events.publish(
                "task.updated",
                serde_json::to_value(&task).unwrap_or_default(),
            );
        }
        match generate_draft_for_task(&state, &task_id).await {
            Ok(outcome) => {
                if let Ok(task) = state.tasks.get(&task_id) {
                    let mut metadata = task.metadata.clone();
                    metadata["draft"] = json!(outcome.draft);
                    metadata["draft_status"] = json!("ready");
                    metadata["draft_model"] = json!(outcome.model);
                    metadata["draft_context_messages"] = json!(outcome.context_messages);
                    metadata["draft_style_samples"] = json!(outcome.style_samples);
                    metadata["draft_target"] = json!(outcome.target);
                    metadata["draft_at"] = json!(Utc::now());
                    if let Value::Object(map) = &mut metadata {
                        map.remove("draft_error");
                    }
                    if let Ok(task) = state.tasks.update_metadata(&task_id, metadata) {
                        let _ = state.events.publish(
                            "task.draft.ready",
                            serde_json::to_value(&task).unwrap_or_default(),
                        );
                    }
                }
            }
            Err(error) => {
                if let Some(task) = set_draft_status(&state, &task_id, "failed", Some(&error)) {
                    let _ = state.events.publish(
                        "task.draft.failed",
                        serde_json::to_value(&task).unwrap_or_default(),
                    );
                }
            }
        }
    });
}

async fn draft_reply(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    if !state.model.get().is_configured() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "MODEL_NOT_CONFIGURED",
            "请先在 Agent 与权限里配置模型",
            false,
        ));
    }
    let outcome = generate_draft_for_task(&state, &task_id)
        .await
        .map_err(|error| ApiError::new(StatusCode::BAD_GATEWAY, "DRAFT_FAILED", error, true))?;
    let _ = state.events.publish(
        "task.draft.generated",
        json!({
            "taskId": task_id,
            "model": outcome.model,
            "contextMessages": outcome.context_messages
        }),
    );
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({
            "draft": outcome.draft,
            "model": outcome.model,
            "contextMessages": outcome.context_messages,
            "styleSamples": outcome.style_samples,
            "target": outcome.target,
        }),
        request_id: request_id(),
    }))
}
async fn get_settings(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Settings> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    Ok(Json(ApiResponse {
        ok: true,
        data: state.settings.get(),
        request_id: request_id(),
    }))
}

async fn update_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(settings): Json<Settings>,
) -> ApiResult<Settings> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let saved = state.settings.set(settings).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "SETTINGS_SAVE_FAILED",
            error,
            false,
        )
    })?;
    let _ = state
        .events
        .publish("settings.updated", json!({ "settings": saved }));
    Ok(Json(ApiResponse {
        ok: true,
        data: saved,
        request_id: request_id(),
    }))
}
#[derive(Debug, serde::Deserialize)]
struct ObservationQuery {
    limit: Option<usize>,
}

async fn list_observations(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ObservationQuery>,
) -> ApiResult<Vec<Observation>> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let limit = query.limit.unwrap_or(100).min(500);
    Ok(Json(ApiResponse {
        ok: true,
        data: state.observations.list(limit),
        request_id: request_id(),
    }))
}

async fn dismiss_observation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(observation_id): Path<String>,
) -> ApiResult<Observation> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let observation = state
        .observations
        .set_status(&observation_id, "dismissed")
        .map_err(|error| {
            ApiError::new(StatusCode::NOT_FOUND, "OBSERVATION_NOT_FOUND", error, false)
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: observation,
        request_id: request_id(),
    }))
}

async fn promote_observation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(observation_id): Path<String>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let observation = state.observations.get(&observation_id).ok_or_else(|| {
        ApiError::new(
            StatusCode::NOT_FOUND,
            "OBSERVATION_NOT_FOUND",
            "observation not found",
            false,
        )
    })?;
    let risk = state.risk.evaluate(&RiskRequest {
        content: observation.content.clone(),
        action_type: "message_reply".to_string(),
        recipient_kind: Some("group".to_string()),
    });
    let task = propose_or_merge(
        &state,
        &IncomingMessage {
            sender: &observation.sender,
            content: &observation.content,
            requester: &observation.sender_open_dingtalk_id,
            conversation_id: &observation.conversation_id,
            message_id: &observation.message_id,
            create_time: &observation.create_time,
            conversation_type: "group",
            conversation_name: &observation.conversation_name,
        },
        &risk,
    )
    .await;
    let updated = state
        .observations
        .set_status(&observation_id, "promoted")
        .map_err(|error| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "OBSERVATION_UPDATE_FAILED",
                error,
                false,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "observation": updated, "task": task }),
        request_id: request_id(),
    }))
}
async fn get_persona(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({
            "global": state.persona.global(),
            "conversations": state.persona.conversations(),
        }),
        request_id: request_id(),
    }))
}

async fn update_global_persona(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(persona): Json<GlobalPersona>,
) -> ApiResult<GlobalPersona> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let saved = state.persona.set_global(persona).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "PERSONA_SAVE_FAILED",
            error,
            false,
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: saved,
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct ConversationQuery {
    conversation_id: String,
}

async fn get_conversation_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ConversationQuery>,
) -> ApiResult<ConversationProfile> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let profile = state
        .persona
        .conversation(&query.conversation_id)
        .unwrap_or_else(|| ConversationProfile {
            conversation_id: query.conversation_id.clone(),
            ..ConversationProfile::default()
        });
    Ok(Json(ApiResponse {
        ok: true,
        data: profile,
        request_id: request_id(),
    }))
}

async fn update_conversation_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ConversationQuery>,
    Json(profile): Json<ConversationProfile>,
) -> ApiResult<ConversationProfile> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let saved = state
        .persona
        .set_conversation(&query.conversation_id, profile)
        .map_err(|error| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "PERSONA_SAVE_FAILED",
                error,
                false,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: saved,
        request_id: request_id(),
    }))
}
const PERSONA_BOOTSTRAP_MAX_CONVERSATIONS: usize = 20;
const PERSONA_BOOTSTRAP_MESSAGES: u32 = 30;
const PERSONA_BOOTSTRAP_BATCH: usize = 5;
const PERSONA_BOOTSTRAP_WAIT_MINUTES: u64 = 30;

#[derive(Debug, Clone)]
struct PersonaChatSample {
    conversation_id: String,
    name: String,
    kind: String,
    transcript: String,
}

#[derive(Debug, serde::Deserialize)]
struct GlobalPersonaDraft {
    #[serde(default)]
    tone: String,
    #[serde(default)]
    principles: String,
    #[serde(default)]
    boundaries: String,
    #[serde(default)]
    signature: String,
}

#[derive(Debug, serde::Deserialize)]
struct ConversationPersonaDraft {
    #[serde(default)]
    conversation_id: String,
    #[serde(default)]
    relationship: String,
    #[serde(default)]
    tone: String,
    #[serde(default)]
    notes: String,
}

fn clean_chat_text(raw: &str, limit: usize) -> String {
    let mut output = String::new();
    let mut count = 0usize;
    let mut pending_space = false;
    for character in raw.chars() {
        let character = if character.is_whitespace() {
            ' '
        } else {
            character
        };
        if character == ' ' {
            pending_space = !output.is_empty();
            continue;
        }
        if pending_space {
            output.push(' ');
            count += 1;
            pending_space = false;
        }
        output.push(character);
        count += 1;
        if count >= limit {
            break;
        }
    }
    output.trim().to_string()
}

fn parse_model_json<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, String> {
    let trimmed = raw.trim();
    let start = trimmed
        .char_indices()
        .find(|(_, character)| *character == '{' || *character == '[')
        .map(|(index, _)| index)
        .ok_or_else(|| format!("模型没有返回 JSON：{trimmed}"))?;
    let end = trimmed
        .char_indices()
        .rev()
        .find(|(_, character)| *character == '}' || *character == ']')
        .map(|(index, _)| index + 1)
        .ok_or_else(|| format!("模型没有返回完整 JSON：{trimmed}"))?;
    serde_json::from_str(&trimmed[start..end])
        .map_err(|error| format!("解析模型 JSON 失败：{error}"))
}

fn normalize_relationship(raw: &str) -> String {
    for value in ["领导", "同事", "跨团队", "客户", "朋友", "其他"] {
        if raw.contains(value) {
            return value.to_string();
        }
    }
    "其他".to_string()
}

async fn wait_for_persona_prerequisites(state: &AppState) -> Result<String, String> {
    let deadline = tokio::time::Instant::now()
        + std::time::Duration::from_secs(PERSONA_BOOTSTRAP_WAIT_MINUTES * 60);
    loop {
        let auth = state.dws.auth_status().await.ok();
        let authenticated = auth
            .as_ref()
            .and_then(|value| value.get("authenticated").and_then(Value::as_bool))
            .unwrap_or(false);
        if authenticated && state.model.get().is_configured() {
            return Ok(auth
                .and_then(|value| {
                    value
                        .get("user_name")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned)
                })
                .unwrap_or_else(|| "我".to_string()));
        }
        let stage = if authenticated {
            "等待模型配置"
        } else {
            "等待钉钉授权"
        };
        state
            .persona_bootstrap
            .set_stage(stage, 0, 0, 0)
            .map_err(|error| error.to_string())?;
        if tokio::time::Instant::now() >= deadline {
            return Err("等待钉钉授权或模型配置超时".to_string());
        }
        tokio::time::sleep(std::time::Duration::from_secs(10)).await;
    }
}

async fn load_persona_samples(
    state: &AppState,
    my_name: &str,
) -> Result<(Vec<PersonaChatSample>, Vec<String>, u32), String> {
    let conversations = state
        .dws
        .list_conversations()
        .await
        .map_err(|error| error.to_string())?;
    let mut chats = conversations
        .get("chats")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    chats.retain(|chat| {
        chat.get("openConversationId")
            .and_then(Value::as_str)
            .map(|value| !value.trim().is_empty())
            .unwrap_or(false)
    });
    chats.sort_by(|left, right| {
        let left = left
            .get("lastMsgCreateAt")
            .and_then(Value::as_str)
            .unwrap_or("");
        let right = right
            .get("lastMsgCreateAt")
            .and_then(Value::as_str)
            .unwrap_or("");
        right.cmp(left)
    });
    let selected: Vec<&Value> = chats
        .iter()
        .take(PERSONA_BOOTSTRAP_MAX_CONVERSATIONS)
        .collect();
    let total = selected.len() as u32;
    if total == 0 {
        return Err("没有读取到钉钉会话".to_string());
    }

    let mut samples = Vec::new();
    let mut my_messages: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    let mut message_count = 0u32;

    for (index, chat) in selected.iter().enumerate() {
        let conversation_id = chat
            .get("openConversationId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let name = chat
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("未命名会话")
            .to_string();
        let kind = chat
            .get("conversationType")
            .and_then(Value::as_str)
            .unwrap_or("group")
            .to_string();
        state
            .persona_bootstrap
            .set_stage(
                &format!("读取最近聊天（{}/{}）", index + 1, total),
                index as u32,
                total,
                message_count,
            )
            .map_err(|error| error.to_string())?;

        let history = match state
            .dws
            .list_messages(&conversation_id, PERSONA_BOOTSTRAP_MESSAGES)
            .await
        {
            Ok(value) => value,
            Err(error) => {
                tracing::warn!(conversation_id, error = %error, "persona bootstrap skip conversation");
                continue;
            }
        };
        let messages = history
            .get("messages")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let mut ordered: Vec<&Value> = messages.iter().collect();
        ordered.reverse();
        let mut lines = Vec::new();
        for message in ordered {
            let sender = message
                .get("sender")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if sender.contains("小钉") || sender.contains("机器人") {
                continue;
            }
            let text = clean_chat_text(
                message.get("text").and_then(Value::as_str).unwrap_or(""),
                180,
            );
            if text.is_empty() {
                continue;
            }
            lines.push(format!("{sender}：{text}"));
            message_count += 1;
            if sender == my_name && seen.insert(text.clone()) && my_messages.len() < 240 {
                my_messages.push(text);
            }
        }
        if lines.len() >= 3 {
            samples.push(PersonaChatSample {
                conversation_id,
                name,
                kind,
                transcript: lines.join("\n"),
            });
        }
        state
            .persona_bootstrap
            .set_stage(
                &format!("读取最近聊天（{}/{}）", index + 1, total),
                (index + 1) as u32,
                total,
                message_count,
            )
            .map_err(|error| error.to_string())?;
    }
    Ok((samples, my_messages, message_count))
}

async fn generate_global_persona(
    state: &AppState,
    my_name: &str,
    samples: &[PersonaChatSample],
    my_messages: &[String],
) -> Result<GlobalPersona, String> {
    let style_corpus = if my_messages.is_empty() {
        samples
            .iter()
            .take(6)
            .map(|sample| sample.transcript.clone())
            .collect::<Vec<_>>()
            .join("\n---\n")
    } else {
        my_messages.join("\n")
    };
    let system = "你是组织沟通风格分析师。根据本人历史发言，提炼稳定、可执行的个人表达风格。只输出一个 JSON 对象，不要 Markdown 代码块，不要解释。";
    let user = format!(
        "本人姓名：{my_name}\n\n以下是本人最近的发言样本（每行一条）：\n{style_corpus}\n\n请输出：\n{{\"tone\":\"语气基线 1-3 句\",\"principles\":\"沟通原则 1-3 句\",\"boundaries\":\"不应替本人承诺或决定的事项 1-3 句\",\"signature\":\"常用表达或口头习惯，没有就留空\"}}\n\n要求：具体、克制，不臆造身份、职位和私人信息。"
    );
    state
        .persona_bootstrap
        .set_stage(
            "生成全局人设",
            samples.len() as u32,
            samples.len() as u32,
            0,
        )
        .map_err(|error| error.to_string())?;
    let _permit = state
        .bootstrap_semaphore
        .acquire()
        .await
        .map_err(|error| error.to_string())?;
    let raw = model::complete(&state.model.get(), system, &user).await?;
    let draft: GlobalPersonaDraft = parse_model_json(&raw)?;
    Ok(GlobalPersona {
        name: my_name.to_string(),
        tone: if draft.tone.trim().is_empty() {
            "自然、简洁，先给结论再补背景".to_string()
        } else {
            draft.tone.trim().to_string()
        },
        principles: if draft.principles.trim().is_empty() {
            "务实、直接、对结果负责".to_string()
        } else {
            draft.principles.trim().to_string()
        },
        boundaries: if draft.boundaries.trim().is_empty() {
            "不承诺时间、价格、金额和合同条款；不替本人做决定".to_string()
        } else {
            draft.boundaries.trim().to_string()
        },
        signature: draft.signature.trim().to_string(),
        updated_at: Some(Utc::now()),
    })
}

async fn generate_conversation_profiles(
    state: &AppState,
    samples: &[PersonaChatSample],
    message_count: u32,
) -> Vec<ConversationProfile> {
    let system = "你是组织关系分析师。根据聊天片段判断本人与该会话对象的关系和沟通方式。只输出 JSON 数组，不要 Markdown 代码块，不要解释。relationship 只能取：领导、同事、跨团队、客户、朋友、其他。";
    let mut profiles = Vec::new();
    let batches = samples.chunks(PERSONA_BOOTSTRAP_BATCH).count();
    for (batch_index, batch) in samples.chunks(PERSONA_BOOTSTRAP_BATCH).enumerate() {
        let _ = state.persona_bootstrap.set_stage(
            &format!("分析会话关系（{}/{}）", batch_index + 1, batches),
            samples.len() as u32,
            samples.len() as u32,
            message_count,
        );
        let mut context = String::new();
        for sample in batch {
            let kind = if sample.kind == "direct" {
                "单聊"
            } else {
                "群聊"
            };
            context.push_str(&format!(
                "会话 ID：{}\n名称：{}\n类型：{}\n最近消息：\n{}\n\n",
                sample.conversation_id, sample.name, kind, sample.transcript
            ));
        }
        let user = format!(
            "以下是需要分析的会话：\n{context}\n请输出 JSON 数组，每个会话一项：\n[{{\"conversation_id\":\"必须原样返回上面的会话 ID\",\"relationship\":\"关系\",\"tone\":\"本人适合的沟通语气\",\"notes\":\"1-2 句注意事项\"}}]"
        );
        let Ok(_permit) = state.bootstrap_semaphore.acquire().await else {
            continue;
        };
        let raw = match model::complete(&state.model.get(), system, &user).await {
            Ok(raw) => raw,
            Err(error) => {
                tracing::warn!(error = %error, "persona bootstrap conversation batch failed");
                continue;
            }
        };
        let drafts: Vec<ConversationPersonaDraft> = match parse_model_json(&raw) {
            Ok(value) => value,
            Err(error) => {
                tracing::warn!(error = %error, "persona bootstrap conversation batch invalid");
                continue;
            }
        };
        for (position, draft) in drafts.into_iter().enumerate() {
            let matched_id = if batch
                .iter()
                .any(|sample| sample.conversation_id == draft.conversation_id)
            {
                draft.conversation_id
            } else if position < batch.len() {
                batch[position].conversation_id.clone()
            } else {
                continue;
            };
            let matched = batch
                .iter()
                .find(|sample| sample.conversation_id == matched_id);
            let Some(matched) = matched else {
                continue;
            };
            profiles.push(ConversationProfile {
                conversation_id: matched.conversation_id.clone(),
                relationship: normalize_relationship(&draft.relationship),
                tone: draft.tone.trim().to_string(),
                notes: if draft.notes.trim().is_empty() {
                    format!("{}：{}", matched.name, matched.kind)
                } else {
                    draft.notes.trim().to_string()
                },
                updated_at: Some(Utc::now()),
            });
        }
    }
    profiles
}

async fn run_persona_bootstrap_job(
    state: &AppState,
) -> Result<(GlobalPersona, Vec<ConversationProfile>, u32), String> {
    let my_name = wait_for_persona_prerequisites(state).await?;
    let (samples, my_messages, message_count) = load_persona_samples(state, &my_name).await?;
    if samples.is_empty() {
        return Err("没有读取到可用于分析的聊天记录".to_string());
    }
    let global = generate_global_persona(state, &my_name, &samples, &my_messages).await?;
    let profiles = generate_conversation_profiles(state, &samples, message_count).await;
    Ok((global, profiles, message_count))
}

fn spawn_persona_bootstrap(state: AppState) {
    tokio::spawn(async move {
        match state.persona_bootstrap.try_begin("准备读取聊天记录") {
            Ok(true) => {}
            Ok(false) => return,
            Err(error) => {
                tracing::warn!(error = %error, "persona bootstrap state failed");
                return;
            }
        }
        let _ = state.events.publish("persona.bootstrap.started", json!({}));
        match run_persona_bootstrap_job(&state).await {
            Ok((global, profiles, messages)) => {
                let applied = if state.persona.global().is_empty() {
                    state.persona.set_global(global.clone()).is_ok()
                } else {
                    false
                };
                for profile in &profiles {
                    if state
                        .persona
                        .conversation(&profile.conversation_id)
                        .is_none()
                    {
                        let _ = state
                            .persona
                            .set_conversation(&profile.conversation_id, profile.clone());
                    }
                }
                match state
                    .persona_bootstrap
                    .finish(global, profiles, applied, messages)
                {
                    Ok(snapshot) => {
                        let _ = state.events.publish(
                            "persona.bootstrap.ready",
                            json!({
                                "applied": snapshot.applied,
                                "conversations": snapshot.conversations.len(),
                                "messages": snapshot.sampled_messages,
                            }),
                        );
                    }
                    Err(error) => {
                        tracing::warn!(error = %error, "persona bootstrap persist failed")
                    }
                }
            }
            Err(error) => {
                let _ = state.persona_bootstrap.fail(error.clone());
                let _ = state
                    .events
                    .publish("persona.bootstrap.failed", json!({ "error": error }));
            }
        }
    });
}

async fn get_persona_bootstrap(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<PersonaBootstrap> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    Ok(Json(ApiResponse {
        ok: true,
        data: state.persona_bootstrap.snapshot(),
        request_id: request_id(),
    }))
}

async fn start_persona_bootstrap(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    if state.persona_bootstrap.snapshot().status == "running" {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "PERSONA_BOOTSTRAP_RUNNING",
            "人设生成正在进行中",
            false,
        ));
    }
    spawn_persona_bootstrap(state);
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "status": "started" }),
        request_id: request_id(),
    }))
}

async fn apply_persona_bootstrap(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<PersonaBootstrap> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let snapshot = state.persona_bootstrap.snapshot();
    if snapshot.status != "ready" {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "PERSONA_BOOTSTRAP_NOT_READY",
            "人设草案尚未生成完成",
            false,
        ));
    }
    let Some(global) = snapshot.global.clone() else {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "PERSONA_BOOTSTRAP_EMPTY",
            "人设草案为空",
            false,
        ));
    };
    state.persona.set_global(global).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "PERSONA_SAVE_FAILED",
            error,
            false,
        )
    })?;
    for profile in &snapshot.conversations {
        let _ = state
            .persona
            .set_conversation(&profile.conversation_id, profile.clone());
    }
    state.persona_bootstrap.mark_applied().map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "PERSONA_BOOTSTRAP_SAVE_FAILED",
            error,
            false,
        )
    })?;
    let _ = state.events.publish(
        "persona.bootstrap.applied",
        json!({ "conversations": snapshot.conversations.len() }),
    );
    Ok(Json(ApiResponse {
        ok: true,
        data: state.persona_bootstrap.snapshot(),
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct MediaQuery {
    token: Option<String>,
}

async fn media_file(
    State(state): State<AppState>,
    Path(file): Path<String>,
    Query(query): Query<MediaQuery>,
) -> axum::response::Response {
    if query.token.as_deref() != Some(state.token.as_str()) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if file.is_empty() || file.contains("..") || file.contains('/') || file.contains('\\') {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let path = media_dir_path(&state).join(&file);
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let headers = [
                (axum::http::header::CONTENT_TYPE, mime_for(&file)),
                (axum::http::header::CACHE_CONTROL, "private, max-age=3600"),
            ];
            (headers, bytes).into_response()
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
async fn backup_data(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let model = state.model.get();
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({
            "version": 1,
            "createdAt": Utc::now(),
            "settings": state.settings.get(),
            "persona": {
                "global": state.persona.global(),
                "conversations": state.persona.conversations(),
            },
            "tasks": state.tasks.list().unwrap_or_default(),
            "observations": state.observations.list(5000),
            "memory": state.memory_snapshot.current(),
            "model": {
                "base_url": model.base_url,
                "model": model.model,
                "context_window": model.context_window,
                "reasoning": model.reasoning,
            }
        }),
        request_id: request_id(),
    }))
}

async fn cleanup_noise(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let my_name = state
        .dws
        .auth_status()
        .await
        .ok()
        .and_then(|value| {
            value
                .get("user_name")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned)
        })
        .unwrap_or_default();
    let keywords = state.settings.get().noise_keywords;
    let tasks = state.tasks.list().unwrap_or_default();
    let mut removed = 0;
    for task in tasks {
        let sender = task
            .metadata
            .get("sender")
            .and_then(Value::as_str)
            .unwrap_or("");
        let is_noise = (!my_name.is_empty() && sender == my_name)
            || keywords.iter().any(|keyword| sender.contains(keyword));
        if is_noise && state.tasks.remove(&task.task_id).is_ok() {
            removed += 1;
        }
    }
    let _ = state
        .events
        .publish("maintenance.cleanup", json!({ "removed": removed }));
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "removed": removed }),
        request_id: request_id(),
    }))
}
#[derive(Debug, serde::Deserialize)]
struct DocQuery {
    node: String,
}

#[derive(Debug, serde::Deserialize)]
struct DriveQuery {
    limit: Option<usize>,
    folder: Option<String>,
}

async fn tool_read_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<DocQuery>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let value = state
        .dws
        .run_json(&["doc", "read", "--node", &query.node, "-f", "json"])
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "DOC_READ_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}

async fn tool_list_drive(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<DriveQuery>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let limit = query.limit.unwrap_or(20).clamp(1, 50).to_string();
    let mut args = vec!["drive", "+list", "--limit", limit.as_str(), "-f", "json"];
    if let Some(folder) = query.folder.as_deref() {
        args.push("--folder");
        args.push(folder);
    }
    let value = state.dws.run_json(&args).await.map_err(|error| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "DRIVE_LIST_FAILED",
            error.to_string(),
            true,
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}

async fn tool_list_bases(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let value = state
        .dws
        .run_json(&["aitable", "base", "list", "--limit", "10", "-f", "json"])
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "AITABLE_LIST_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}
async fn get_risk_rules(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Vec<RiskRule>> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    Ok(Json(ApiResponse {
        ok: true,
        data: state.risk.rules(),
        request_id: request_id(),
    }))
}

async fn update_risk_rules(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(rules): Json<Vec<RiskRule>>,
) -> ApiResult<Vec<RiskRule>> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let saved = state.risk.set(rules).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "RISK_RULES_SAVE_FAILED",
            error,
            false,
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: saved,
        request_id: request_id(),
    }))
}

async fn analyze_risk(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let config = state.model.get();
    if !config.is_configured() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "MODEL_NOT_CONFIGURED",
            "请先配置模型",
            false,
        ));
    }
    let rules = state.risk.rules();
    let recent = state
        .tasks
        .list()
        .unwrap_or_default()
        .into_iter()
        .take(20)
        .map(|task| format!("[{}] {}：{}", task.state as u8, task.title, task.objective))
        .collect::<Vec<_>>()
        .join("\n");
    let system = "你是个人数字分身的风险规则顾问。根据用户最近的任务内容，找出可能被漏掉的风险（承诺、价格、合同、隐私、身份质疑、对外发布等）。输出 0-5 条简洁建议，每条一行，说明触发词和建议动作。不要输出与风险无关的内容。";
    let user = format!(
        "当前规则：\n{}\n\n最近任务：\n{}\n\n请给出建议。",
        serde_json::to_string_pretty(&rules).unwrap_or_default(),
        recent
    );
    let suggestions = model::complete(&config, system, &user)
        .await
        .map_err(|error| {
            ApiError::new(StatusCode::BAD_GATEWAY, "RISK_ANALYZE_FAILED", error, true)
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "suggestions": suggestions }),
        request_id: request_id(),
    }))
}
#[derive(Debug, serde::Deserialize)]
struct CreateDocRequest {
    name: String,
    content: String,
    folder: Option<String>,
}

async fn tool_create_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<CreateDocRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let root = std::env::current_dir().map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "WORKDIR_UNAVAILABLE",
            error.to_string(),
            false,
        )
    })?;
    let content_file =
        write_outbox_file(&root, "doc", "md", &request.content).map_err(|error| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "OUTBOX_WRITE_FAILED",
                error,
                false,
            )
        })?;
    let mut args = vec![
        "doc",
        "create",
        "--name",
        request.name.as_str(),
        "--content-file",
        content_file.as_str(),
        "--yes",
        "-f",
        "json",
    ];
    if let Some(folder) = request.folder.as_deref() {
        args.push("--folder");
        args.push(folder);
    }
    let value = state
        .dws
        .run_json_in_dir(&args, &root)
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "DOC_CREATE_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct UploadDriveRequest {
    file_path: String,
    folder: Option<String>,
}

async fn tool_upload_drive(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<UploadDriveRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let source = std::path::PathBuf::from(&request.file_path);
    if !source.is_file() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "FILE_NOT_FOUND",
            "本地文件不存在",
            false,
        ));
    }
    let root = std::env::current_dir().map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "WORKDIR_UNAVAILABLE",
            error.to_string(),
            false,
        )
    })?;
    let outbox = root.join("work").join("outbox");
    std::fs::create_dir_all(&outbox).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "OUTBOX_UNAVAILABLE",
            error.to_string(),
            false,
        )
    })?;
    let file_name = source
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("upload.bin")
        .to_string();
    let target = outbox.join(&file_name);
    std::fs::copy(&source, &target).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "UPLOAD_COPY_FAILED",
            error.to_string(),
            false,
        )
    })?;
    let relative = format!("work/outbox/{file_name}");
    let mut args = vec![
        "drive",
        "+upload",
        "--file",
        relative.as_str(),
        "--yes",
        "-f",
        "json",
    ];
    if let Some(folder) = request.folder.as_deref() {
        args.push("--folder");
        args.push(folder);
    }
    let value = state
        .dws
        .run_json_in_dir(&args, &root)
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "DRIVE_UPLOAD_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct CreateRecordRequest {
    base_id: String,
    table_id: String,
    records: Value,
}

async fn tool_create_record(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<CreateRecordRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let records = serde_json::to_string(&request.records).map_err(|error| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "RECORDS_INVALID",
            error.to_string(),
            false,
        )
    })?;
    let root = std::env::current_dir().map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "WORKDIR_UNAVAILABLE",
            error.to_string(),
            false,
        )
    })?;
    let records_file = write_outbox_file(&root, "records", "json", &records).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "OUTBOX_WRITE_FAILED",
            error,
            false,
        )
    })?;
    let args = vec![
        "aitable",
        "record",
        "create",
        "--base-id",
        request.base_id.as_str(),
        "--table-id",
        request.table_id.as_str(),
        "--records-file",
        records_file.as_str(),
        "--yes",
        "-f",
        "json",
    ];
    let value = state
        .dws
        .run_json_in_dir(&args, &root)
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "RECORD_CREATE_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}
#[derive(Debug, serde::Deserialize)]
struct DocUpdateRequest {
    node: String,
    content: String,
    mode: String,
}

async fn tool_update_doc(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<DocUpdateRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let mode = match request.mode.as_str() {
        "append" => "append",
        "overwrite" => "overwrite",
        _ => {
            return Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_MODE",
                "mode 只能是 append 或 overwrite",
                false,
            ));
        }
    };
    let root = std::env::current_dir().map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "WORKDIR_UNAVAILABLE",
            error.to_string(),
            false,
        )
    })?;
    let content_file =
        write_outbox_file(&root, "doc", "md", &request.content).map_err(|error| {
            ApiError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "OUTBOX_WRITE_FAILED",
                error,
                false,
            )
        })?;
    let args = vec![
        "doc",
        "update",
        "--node",
        request.node.as_str(),
        "--content-file",
        content_file.as_str(),
        "--mode",
        mode,
        "--yes",
        "-f",
        "json",
    ];
    let value = state
        .dws
        .run_json_in_dir(&args, &root)
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "DOC_UPDATE_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct DriveDownloadRequest {
    node: String,
    filename: String,
}

async fn tool_download_drive(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<DriveDownloadRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let filename = request.filename.trim();
    if filename.is_empty()
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
    {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_FILENAME",
            "文件名不合法",
            false,
        ));
    }
    let dir = media_dir_path(&state);
    std::fs::create_dir_all(&dir).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "MEDIA_DIR_FAILED",
            error.to_string(),
            false,
        )
    })?;
    let args = vec![
        "drive",
        "+download",
        "--node",
        request.node.as_str(),
        "--output",
        filename,
        "--yes",
        "-f",
        "json",
    ];
    let value = state
        .dws
        .run_json_in_dir(&args, &dir)
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "DRIVE_DOWNLOAD_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: json!({ "filename": filename, "result": value }),
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct RecordUpdateRequest {
    base_id: String,
    table_id: String,
    records: Value,
}

async fn tool_update_record(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RecordUpdateRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    let records = serde_json::to_string(&request.records).map_err(|error| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "RECORDS_INVALID",
            error.to_string(),
            false,
        )
    })?;
    let root = std::env::current_dir().map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "WORKDIR_UNAVAILABLE",
            error.to_string(),
            false,
        )
    })?;
    let records_file = write_outbox_file(&root, "records", "json", &records).map_err(|error| {
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "OUTBOX_WRITE_FAILED",
            error,
            false,
        )
    })?;
    let args = vec![
        "aitable",
        "record",
        "update",
        "--base-id",
        request.base_id.as_str(),
        "--table-id",
        request.table_id.as_str(),
        "--records-file",
        records_file.as_str(),
        "--yes",
        "-f",
        "json",
    ];
    let value = state
        .dws
        .run_json_in_dir(&args, &root)
        .await
        .map_err(|error| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "RECORD_UPDATE_FAILED",
                error.to_string(),
                true,
            )
        })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}

#[derive(Debug, serde::Deserialize)]
struct RecordDeleteRequest {
    base_id: String,
    table_id: String,
    record_ids: Vec<String>,
}

async fn tool_delete_record(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<RecordDeleteRequest>,
) -> ApiResult<serde_json::Value> {
    if !authorized(&headers, &state.token) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "invalid install token",
            false,
        ));
    }
    if request.record_ids.is_empty() {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "RECORD_IDS_EMPTY",
            "请提供要删除的记录 ID",
            false,
        ));
    }
    let ids = request.record_ids.join(",");
    let args = vec![
        "aitable",
        "record",
        "delete",
        "--base-id",
        request.base_id.as_str(),
        "--table-id",
        request.table_id.as_str(),
        "--record-ids",
        ids.as_str(),
        "--yes",
        "-f",
        "json",
    ];
    let value = state.dws.run_json(&args).await.map_err(|error| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "RECORD_DELETE_FAILED",
            error.to_string(),
            true,
        )
    })?;
    Ok(Json(ApiResponse {
        ok: true,
        data: value,
        request_id: request_id(),
    }))
}
fn app(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/api/v1/status", get(status))
        .route("/api/v1/agents", get(agents))
        .route("/api/v1/dws/status", get(dws_status))
        .route("/api/v1/memory/stats", get(memory_stats))
        .route("/api/v1/memory/graph", get(memory_graph))
        .route(
            "/api/v1/model",
            get(get_model_config).put(update_model_config),
        )
        .route(
            "/api/v1/model/test",
            axum::routing::post(test_model_connection),
        )
        .route("/api/v1/model/list", get(list_model_catalog))
        .route("/api/v1/observations", get(list_observations))
        .route(
            "/api/v1/observations/{observation_id}/dismiss",
            axum::routing::post(dismiss_observation),
        )
        .route(
            "/api/v1/observations/{observation_id}/promote",
            axum::routing::post(promote_observation),
        )
        .route("/api/v1/settings", get(get_settings).put(update_settings))
        .route("/api/v1/media/{file}", get(media_file))
        .route("/api/v1/backup", get(backup_data))
        .route(
            "/api/v1/risk/rules",
            get(get_risk_rules).put(update_risk_rules),
        )
        .route("/api/v1/risk/analyze", axum::routing::post(analyze_risk))
        .route("/api/v1/tools/doc", get(tool_read_doc))
        .route("/api/v1/tools/drive", get(tool_list_drive))
        .route("/api/v1/tools/aitable/bases", get(tool_list_bases))
        .route(
            "/api/v1/tools/doc/create",
            axum::routing::post(tool_create_doc),
        )
        .route(
            "/api/v1/tools/drive/upload",
            axum::routing::post(tool_upload_drive),
        )
        .route(
            "/api/v1/tools/aitable/record",
            axum::routing::post(tool_create_record),
        )
        .route(
            "/api/v1/tools/doc/update",
            axum::routing::post(tool_update_doc),
        )
        .route(
            "/api/v1/tools/drive/download",
            axum::routing::post(tool_download_drive),
        )
        .route(
            "/api/v1/tools/aitable/record/update",
            axum::routing::post(tool_update_record),
        )
        .route(
            "/api/v1/tools/aitable/record/delete",
            axum::routing::post(tool_delete_record),
        )
        .route(
            "/api/v1/maintenance/cleanup-noise",
            axum::routing::post(cleanup_noise),
        )
        .route("/api/v1/persona", get(get_persona))
        .route(
            "/api/v1/persona/global",
            axum::routing::put(update_global_persona),
        )
        .route(
            "/api/v1/persona/conversation",
            get(get_conversation_profile).put(update_conversation_profile),
        )
        .route(
            "/api/v1/persona/bootstrap",
            get(get_persona_bootstrap).post(start_persona_bootstrap),
        )
        .route(
            "/api/v1/persona/bootstrap/apply",
            axum::routing::post(apply_persona_bootstrap),
        )
        .route(
            "/api/v1/memory/initialize",
            axum::routing::post(initialize_memory),
        )
        .route("/api/v1/events", get(ws_events))
        .route(
            "/api/v1/tools/dingtalk/message-send",
            axum::routing::post(send_dingtalk_message),
        )
        .route("/api/v1/risk/evaluate", axum::routing::post(evaluate_risk))
        .route("/api/v1/tasks", get(list_tasks).post(create_task))
        .route("/api/v1/tasks/{task_id}", get(get_task))
        .route(
            "/api/v1/tasks/{task_id}/execute",
            axum::routing::post(execute_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/reply",
            axum::routing::post(reply_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/draft",
            axum::routing::post(draft_reply),
        )
        .route(
            "/api/v1/tasks/{task_id}/approve",
            axum::routing::post(approve_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/start",
            axum::routing::post(start_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/submit",
            axum::routing::post(submit_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/verify",
            axum::routing::post(verify_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/reject",
            axum::routing::post(reject_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/cancel",
            axum::routing::post(cancel_task),
        )
        .route(
            "/api/v1/tasks/{task_id}/reopen",
            axum::routing::post(reopen_task),
        )
        .layer(cors_layer())
        .with_state(state)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "twin_service=info".into()),
        )
        .init();

    let args = Args::parse();
    let dws = DwsClient::new(args.dws_bin);
    let gateway = DingTalkGateway::new(dws.clone());
    let memory = Arc::new(GrafeoMemoryStore::default());
    let memory_snapshot = Arc::new(MemorySnapshotStore::open(args.data_dir.join("memory.json")));
    let model = Arc::new(ModelConfigStore::open(args.data_dir.join("model.json")));
    let settings = Arc::new(SettingsStore::open(args.data_dir.join("settings.json")));
    let observations = Arc::new(ObservationStore::open(
        args.data_dir.join("observations.json"),
    ));
    let persona = Arc::new(PersonaStore::open(args.data_dir.join("persona.json")));
    let persona_bootstrap = Arc::new(PersonaBootstrapStore::open(
        args.data_dir.join("persona_bootstrap.json"),
    ));
    {
        let loaded = memory_snapshot.current();
        for node in loaded.nodes {
            let _ = memory.upsert_node(node);
        }
        for edge in loaded.edges {
            let _ = memory.upsert_edge(edge);
        }
    }
    let state = AppState {
        token: args.token.clone(),
        started_at: Utc::now(),
        memory: memory.clone(),
        memory_snapshot,
        model,
        draft_semaphore: Arc::new(tokio::sync::Semaphore::new(1)),
        bootstrap_semaphore: Arc::new(tokio::sync::Semaphore::new(1)),
        settings,
        observations,
        persona,
        persona_bootstrap,
        tasks: Arc::new(
            FileTaskStore::open(args.data_dir.join("tasks.json"))
                .map_err(|error| anyhow::anyhow!("failed to open task store: {error}"))?,
        ),
        risk: Arc::new(RiskRuleStore::open(args.data_dir.join("risk_rules.json"))),
        workspace_root: args.workspace_root,
        events: EventBus::default(),
        dws,
        gateway,
        codex: CodexAdapter,
    };
    // 首次使用且人设全空时，后台根据最近聊天记录自动生成，避免用户从空白开始。
    let _ = state.persona_bootstrap.reset_interrupted();
    if state.persona.global().is_empty() && state.persona_bootstrap.snapshot().status != "ready" {
        spawn_persona_bootstrap(state.clone());
    }
    let listener = tokio::net::TcpListener::bind(args.bind).await?;
    tracing::info!(bind = %args.bind, "twin-service started");
    let (shutdown_tx, shutdown_rx) = tokio::sync::watch::channel(false);
    if args.exit_on_stdin_close {
        let tx = shutdown_tx.clone();
        tokio::task::spawn_blocking(move || {
            use std::io::Read;
            let mut stdin = std::io::stdin();
            let mut buffer = [0u8; 64];
            loop {
                match stdin.read(&mut buffer) {
                    Ok(0) | Err(_) => {
                        tracing::info!("parent closed stdin, shutting down");
                        let _ = tx.send(true);
                        break;
                    }
                    Ok(_) => {}
                }
            }
        });
    }
    let event_task = if args.listen_im {
        Some(tokio::spawn(run_event_listener(
            state.clone(),
            args.auto_propose_messages,
            shutdown_rx,
        )))
    } else {
        None
    };
    let mut serve_rx = shutdown_tx.subscribe();
    axum::serve(listener, app(state))
        .with_graceful_shutdown(async move {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {
                    tracing::info!("shutdown requested");
                }
                _ = async {
                    let _ = serve_rx.changed().await;
                } => {}
            }
        })
        .await?;
    let _ = shutdown_tx.send(true);
    if let Some(task) = event_task {
        let _ = task.await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conversation_memory_builds_people_and_groups() {
        let chats = vec![
            json!({
                "openConversationId": "c1",
                "name": "张三",
                "conversationType": "direct",
                "memberCount": 2
            }),
            json!({
                "openConversationId": "g1",
                "name": "项目群",
                "conversationType": "group",
                "memberCount": 8
            }),
        ];
        let (nodes, edges) = build_conversation_memory(&chats);
        assert_eq!(nodes.len(), 3);
        assert_eq!(edges.len(), 2);
        assert!(
            nodes
                .iter()
                .any(|node| node.kind == NodeKind::Person && node.label == "张三")
        );
        assert!(edges.iter().any(|edge| edge.relation == "member_of"));
    }
    #[test]
    fn draft_prompt_includes_target_and_style() {
        let task = Task::new(
            "回复 mo",
            "测试",
            DeliverableType::MessageDraft,
            RiskLevel::L1,
            "mo",
            "owner",
        );
        let messages = vec![
            json!({ "sender": "mo", "text": "收到测试" }),
            json!({ "sender": "我", "text": "我看一下" }),
        ];
        let (system, user, style, target) =
            build_draft_prompt(&task, &messages, "我", &GlobalPersona::default(), None);
        assert_eq!(target, "mo");
        assert_eq!(style, 1);
        assert!(system.contains("mo"));
        assert!(system.contains("我看一下"));
        assert!(user.contains("收到测试"));
    }
    #[test]
    fn group_draft_uses_task_sender_as_target() {
        let mut task = Task::new(
            "群里回复",
            "测试",
            DeliverableType::MessageDraft,
            RiskLevel::L1,
            "kira",
            "owner",
        );
        task.metadata = json!({
            "conversation_type": "group",
            "sender": "kira",
            "last_message": "@我 说说话"
        });
        let messages = vec![
            json!({ "sender": "路人甲", "text": "随便说说" }),
            json!({ "sender": "kira", "text": "@我 说说话" }),
        ];
        let (system, _user, _style, target) =
            build_draft_prompt(&task, &messages, "我", &GlobalPersona::default(), None);
        assert_eq!(target, "kira");
        assert!(system.contains("当前是群聊"));
        assert!(system.contains("触发消息：@我 说说话"));
        assert!(system.contains("不要主动欢迎"));
    }

    #[test]
    fn constant_time_compare_works() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }

    #[test]
    fn authorization_header_is_parsed() {
        let mut headers = HeaderMap::new();
        headers.insert("authorization", "Bearer dev-token".parse().unwrap());
        assert!(authorized(&headers, "dev-token"));
        assert!(!authorized(&headers, "other"));
    }

    #[test]
    fn chat_text_is_normalized_and_truncated() {
        let text = clean_chat_text("  你好\n\n 世界\t！  ", 10);
        assert_eq!(text, "你好 世界 ！");
        assert_eq!(clean_chat_text("一二三四五六", 3), "一二三");
    }

    #[test]
    fn model_json_accepts_fenced_output() {
        let parsed: serde_json::Value =
            parse_model_json("```json\n{\"tone\":\"简洁\"}\n```").unwrap();
        assert_eq!(parsed["tone"], "简洁");
    }

    #[test]
    fn relationship_is_normalized() {
        assert_eq!(normalize_relationship("跨团队协作"), "跨团队");
        assert_eq!(normalize_relationship("直属领导"), "领导");
        assert_eq!(normalize_relationship("陌生人"), "其他");
    }
}

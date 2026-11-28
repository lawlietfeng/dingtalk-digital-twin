# 本地 API 契约 v1

> 状态：本文描述目标契约，同时标注当前实现差异。实际路由以 `crates/twin-service/src/main.rs` 的 `app()` 为准。

## 1. 传输

当前实现：

- 桌面端默认监听 `127.0.0.1:38080`
- 开发模式可通过 `--bind` 修改
- HTTP JSON API + WebSocket 事件流
- 所有业务 API 需要安装令牌
- `/health` 不需要令牌

目标：

- 默认随机端口，写入安装状态文件
- 只监听回环地址，不允许局域网和公网访问

## 2. 鉴权

请求头：

```http
Authorization: Bearer <install-token>
X-Request-Id: <uuid>
Idempotency-Key: <optional>
```

当前实现：

- 桌面端生成 64 位随机安装令牌
- 令牌保存在 `%LOCALAPPDATA%\com.lawliet.digitaltwin\install-token`
- 当前使用 Windows DPAPI 加密，文件内容以 `dpapi:` 开头
- 服务端使用常量时间比较
- WebSocket 使用查询参数 `?token=<install-token>`

已完成：

- 安装令牌进入 DPAPI 保护存储

目标：

- 高风险动作需要客户端重新验证
- Agent 令牌有效期和工具范围绑定已完成

## 3. 响应信封

当前实现：

```json
{
  "ok": true,
  "data": {},
  "request_id": "uuid"
}
```

失败：

```json
{
  "ok": false,
  "error": {
    "code": "TASK_STATE_INVALID",
    "message": "任务状态不允许该操作",
    "retryable": false,
    "details": {}
  },
  "request_id": "uuid"
}
```

字段使用 `snake_case`，不是 `requestId`。

## 4. 当前已实现接口

### 状态与基础

```text
GET /health
GET /api/v1/status
GET /api/v1/agents
GET /api/v1/dws/status
```

### 记忆

```text
GET  /api/v1/memory/stats
GET  /api/v1/memory/graph
POST /api/v1/memory/initialize
```

### 模型

```text
GET  /api/v1/model
PUT  /api/v1/model
POST /api/v1/model/test
GET  /api/v1/model/list
```

### 观察项

```text
GET  /api/v1/observations
POST /api/v1/observations/{observation_id}/dismiss
POST /api/v1/observations/{observation_id}/promote
```

### 噪音规则

```text
GET    /api/v1/noise/rules
POST   /api/v1/noise/rules
DELETE /api/v1/noise/rules/{conversation_id}
```

### 设置与媒体

```text
GET  /api/v1/settings
PUT  /api/v1/settings
GET  /api/v1/media/{file}
```

### 备份和运维

```text
GET  /api/v1/backup
POST /api/v1/maintenance/cleanup-noise
```

### 风险

```text
GET  /api/v1/risk/rules
PUT  /api/v1/risk/rules
POST /api/v1/risk/analyze
POST /api/v1/risk/evaluate
```

### 工具

```text
GET  /api/v1/tools/doc
GET  /api/v1/tools/drive
GET  /api/v1/tools/aitable/bases
POST /api/v1/tools/doc/create
POST /api/v1/tools/doc/update
POST /api/v1/tools/drive/upload
POST /api/v1/tools/drive/download
POST /api/v1/tools/aitable/record
POST /api/v1/tools/aitable/record/update
POST /api/v1/tools/aitable/record/delete
POST /api/v1/tools/dingtalk/message-send
GET  /api/v1/tools/calendar/today
GET  /api/v1/tools/calendar/week
POST /api/v1/tools/calendar/create
POST /api/v1/tools/calendar/reschedule
POST /api/v1/tools/calendar/cancel
GET  /api/v1/tools/todo/related
GET  /api/v1/tools/todo/{task_id}
POST /api/v1/tools/todo/create
POST /api/v1/tools/todo/update
POST /api/v1/tools/todo/complete
POST /api/v1/tools/todo/delete
```

写工具已接入审批和审计；调用时必须带 `X-Approval-Id`。主人 / Agent 令牌基础隔离已完成；统一回读和幂等待补。

### Agent 只读工具网关

```text
POST /api/v1/agent/tools/call
请求头：X-Agent-Token: <任务级令牌>
请求体：{"tool":"calendar.today","arguments":{}}
```

允许的只读工具：

```text
memory.graph
memory.context
calendar.today
calendar.week
todo.related
todo.get
doc.read
drive.list
aitable.bases
```

规则：

- 令牌按任务临时签发，任务结束立即移除
- 主人安装令牌不能调用该接口
- 写工具返回 `AGENT_TOOL_NOT_ALLOWED`
- 令牌有效期 65 分钟，绑定任务和工具范围，任务结束立即撤销

### 审批与审计

```text
GET  /api/v1/approvals
POST /api/v1/approvals
POST /api/v1/approvals/{approval_id}/approve
POST /api/v1/approvals/{approval_id}/reject
GET  /api/v1/audit
```

### 人设

```text
GET  /api/v1/persona
PUT  /api/v1/persona/global
GET  /api/v1/persona/conversation
PUT  /api/v1/persona/conversation
GET  /api/v1/persona/bootstrap
POST /api/v1/persona/bootstrap
POST /api/v1/persona/bootstrap/apply
GET  /api/v1/persona/conversation/messages/count
GET  /api/v1/persona/conversation/generate
POST /api/v1/persona/conversation/generate
GET  /api/v1/persona/conversation/generate/{job_id}
POST /api/v1/persona/conversation/generate/{job_id}/cancel
POST /api/v1/persona/conversation/generate/{job_id}/resume
```

### 任务

```text
GET  /api/v1/tasks
POST /api/v1/tasks
GET  /api/v1/tasks/{task_id}
GET  /api/v1/tasks/{task_id}/messages?limit=20&page_token=<cursor>
POST /api/v1/tasks/{task_id}/execute
POST /api/v1/tasks/{task_id}/reply
POST /api/v1/tasks/{task_id}/draft
POST /api/v1/tasks/{task_id}/approve
POST /api/v1/tasks/{task_id}/start
POST /api/v1/tasks/{task_id}/submit
POST /api/v1/tasks/{task_id}/verify
POST /api/v1/tasks/{task_id}/reject
POST /api/v1/tasks/{task_id}/cancel
POST /api/v1/tasks/{task_id}/reopen
```

`/messages` 优先读取本地会话缓存（`data_dir/chat_cache`），30 秒内直接返回；过期或传 `refresh=true` 时按最后消息时间增量拉取新消息。返回 `messages`、`has_more`、`next_page_token`、`cached`、`warning`。每条消息包含 `display_text` 和 `images`；图片会缓存到 `media_dir`（默认 `data_dir/work/media`，相对路径按 `data_dir` 解析），并通过 `/api/v1/media/{file}` 返回。图片下载失败时 `images[].file` 为空并返回 `error`。聊天记录不写入任务列表。

### 事件

```text
GET /api/v1/events?token=<install-token>
```

## 5. 当前 WebSocket 事件格式

服务端实际输出：

```json
{
  "type": "task.state.changed",
  "eventId": "uuid",
  "occurredAt": "2026-11-26T08:00:00Z",
  "data": {}
}
```

当前客户端代码期待的是 `event_type`、`occurred_at`、`payload`，字段不一致，导致实时事件被忽略，客户端目前主要依赖 10 秒轮询刷新。这是已知问题，计划统一为 `type`、`event_id`、`occurred_at`、`data`，并同步修改客户端。

## 6. 目标接口但当前未实现

以下接口在早期契约中出现，但当前没有路由：

```text
POST /api/v1/service/pause
POST /api/v1/service/resume
POST /api/v1/agents/detect
POST /api/v1/agents/{id}/test
PATCH /api/v1/agents/{id}
POST /api/v1/tasks/proposals
GET  /api/v1/tasks/{taskId}/events
GET  /api/v1/memory/search
GET  /api/v1/memory/inbox
POST /api/v1/memory/{memoryId}/confirm
POST /api/v1/memory/{memoryId}/reject
POST /api/v1/memory/conflicts/{conflictId}/resolve
POST /api/v1/risk/simulate
GET  /api/v1/permissions
PUT  /api/v1/permissions/workspace
POST /api/v1/permissions/full-access/start
POST /api/v1/permissions/full-access/stop
GET  /api/v1/audit
GET  /api/v1/audit/{eventId}
GET  /api/v1/storage
POST /api/v1/storage/cache/clear
POST /api/v1/backup/restore
```

## 6.1 桌面端命令

多企业账号和 DWS 升级当前通过 Tauri 命令实现，不占用 HTTP API：

```text
bootstrap
profiles_list
profiles_login
profiles_switch
profiles_logout
profiles_delete_data
dws_version_info
dws_upgrade
dws_rollback
```

### 记忆与备份

```text
GET  /api/v1/memory/candidates
POST /api/v1/memory/candidates/{id}/confirm
POST /api/v1/memory/candidates/{id}/reject
POST /api/v1/memory/query
DELETE /api/v1/memory/{memory_id}
GET  /api/v1/storage
GET  /api/v1/backups
POST /api/v1/backups
POST /api/v1/backups/{backup_id}/restore
DELETE /api/v1/backups/{backup_id}
```
## 7. 错误码

当前常见错误码：

```text
UNAUTHORIZED
FORBIDDEN
NOT_FOUND
CONFLICT
FULL_ACCESS_REQUIRED
DWS_UNAVAILABLE
DWS_EMPTY_RESULT
TASK_NOT_FOUND
TASK_STATE_INVALID
TASK_STORE_ERROR
WORKSPACE_ERROR
MODEL_UNAVAILABLE
DINGTALK_GATEWAY_ERROR
INTERNAL_ERROR
```

## 8. 当前约束

- 所有业务请求必须带安装令牌
- 状态变更由服务端状态机校验
- 客户端不直接持有 DWS Token
- 任务 ID 稳定
- 当前列表接口多数没有分页，桌面端单用户场景可接受
- 当前写请求没有普遍支持 `Idempotency-Key`
- 高风险确认和审计已接入；统一回读和幂等待补

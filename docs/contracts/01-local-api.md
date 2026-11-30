# 本地 API 契约 v1

状态：当前事实 + 目标差异
最后核对：2026-11-30
适用版本：`v0.1.1` 开发者预览版
事实来源：`crates/twin-service/src/main.rs` 的 `app()`

## 1. 传输

当前实现：

- 桌面端默认监听 `127.0.0.1:38080`
- HTTP JSON API + WebSocket 事件流
- 开发模式可通过 `--bind` 修改监听地址
- `/health` 不需要鉴权
- 其他业务 API 默认需要安装令牌

目标状态：

- 默认随机端口，并写入安装状态文件
- 只允许回环地址访问

## 2. 鉴权

### 安装令牌

```http
Authorization: Bearer <install-token>
```

当前实现：

- Windows：DPAPI 加密，文件内容以 `dpapi:` 开头
- macOS：安装令牌文件权限为 `0600`
- 服务端使用常量时间比较
- WebSocket 通过查询参数 `?token=<install-token>` 鉴权

### Agent 令牌

```http
X-Agent-Token: <task-token>
```

规则：

- 按任务临时签发
- 绑定任务、工具白名单和有效期
- 默认有效期 65 分钟
- 任务结束、取消或重复执行时撤销
- 主人安装令牌不能冒充 Agent 令牌

### 写操作审批

写工具需要：

```http
X-Approval-Id: <approval-id>
```

审批绑定工具、对象、参数哈希，10 分钟有效且只能使用一次。

## 3. 响应信封

成功：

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

实际 wire format 使用 `snake_case`。

## 4. 完整路由清单

当前共 99 条路由。除特别标注外，均使用安装令牌。

| 方法 | 路径 | 鉴权 |
|---|---|---|
| GET | `/health` | 无 |
| GET | `/api/v1/status` | 安装令牌 |
| GET | `/api/v1/agents` | 安装令牌 |
| GET | `/api/v1/permissions` | 安装令牌 |
| POST | `/api/v1/permissions/full-access/start` | 安装令牌 |
| POST | `/api/v1/permissions/full-access/stop` | 安装令牌 |
| GET | `/api/v1/dws/status` | 安装令牌 |
| GET | `/api/v1/memory/stats` | 安装令牌 |
| GET | `/api/v1/memory/graph` | 安装令牌 |
| PUT | `/api/v1/memory/relationships/{target_id}` | 安装令牌 |
| GET | `/api/v1/memory/relationships/review` | 安装令牌 |
| GET, POST | `/api/v1/memory/relationship-feedback` | 安装令牌 |
| GET | `/api/v1/memory/relationship-feedback/summary` | 安装令牌 |
| GET, POST | `/api/v1/memory/candidates` | 安装令牌 |
| POST | `/api/v1/memory/candidates/{candidate_id}/confirm` | 安装令牌 |
| POST | `/api/v1/memory/candidates/{candidate_id}/reject` | 安装令牌 |
| POST | `/api/v1/memory/query` | 安装令牌 |
| POST | `/api/v1/memory/learn` | 安装令牌 |
| POST | `/api/v1/memory/ask` | 安装令牌 |
| DELETE | `/api/v1/memory/nodes/{node_id}` | 安装令牌 |
| DELETE | `/api/v1/memory/edges/{edge_id}` | 安装令牌 |
| GET | `/api/v1/memory/conflicts` | 安装令牌 |
| GET | `/api/v1/memory/conflicts/weekly` | 安装令牌 |
| POST | `/api/v1/memory/conflicts/{conflict_id}/resolve` | 安装令牌 |
| GET, PUT | `/api/v1/model` | 安装令牌 |
| POST | `/api/v1/model/test` | 安装令牌 |
| GET | `/api/v1/model/list` | 安装令牌 |
| GET | `/api/v1/observations` | 安装令牌 |
| POST | `/api/v1/observations/{observation_id}/dismiss` | 安装令牌 |
| POST | `/api/v1/observations/{observation_id}/promote` | 安装令牌 |
| GET, POST | `/api/v1/noise/rules` | 安装令牌 |
| DELETE | `/api/v1/noise/rules/{conversation_id}` | 安装令牌 |
| GET, PUT | `/api/v1/settings` | 安装令牌 |
| GET | `/api/v1/media/{file}` | 安装令牌 |
| GET | `/api/v1/backup` | 安装令牌 |
| GET, POST | `/api/v1/backups` | 安装令牌 |
| POST | `/api/v1/backups/{file_name}/restore` | 安装令牌 |
| DELETE | `/api/v1/backups/{file_name}` | 安装令牌 |
| GET, PUT | `/api/v1/risk/rules` | 安装令牌 |
| POST | `/api/v1/risk/analyze` | 安装令牌 |
| GET, POST | `/api/v1/approvals` | 安装令牌 |
| POST | `/api/v1/approvals/{approval_id}/approve` | 安装令牌 |
| POST | `/api/v1/approvals/{approval_id}/reject` | 安装令牌 |
| GET | `/api/v1/audit` | 安装令牌 |
| GET | `/api/v1/tools/doc` | 安装令牌 |
| GET | `/api/v1/tools/drive` | 安装令牌 |
| GET | `/api/v1/tools/aitable/bases` | 安装令牌 |
| GET | `/api/v1/tools/calendar/today` | 安装令牌 |
| GET | `/api/v1/tools/calendar/week` | 安装令牌 |
| POST | `/api/v1/tools/calendar/create` | 安装令牌 |
| POST | `/api/v1/tools/calendar/reschedule` | 安装令牌 |
| POST | `/api/v1/tools/calendar/cancel` | 安装令牌 |
| GET | `/api/v1/tools/todo/related` | 安装令牌 |
| GET | `/api/v1/tools/todo/{task_id}` | 安装令牌 |
| POST | `/api/v1/tools/todo/create` | 安装令牌 |
| POST | `/api/v1/tools/todo/update` | 安装令牌 |
| POST | `/api/v1/tools/todo/complete` | 安装令牌 |
| POST | `/api/v1/tools/todo/delete` | 安装令牌 |
| POST | `/api/v1/tools/doc/create` | 安装令牌 |
| POST | `/api/v1/tools/drive/upload` | 安装令牌 |
| POST | `/api/v1/tools/aitable/record` | 安装令牌 |
| POST | `/api/v1/tools/doc/update` | 安装令牌 |
| POST | `/api/v1/tools/drive/download` | 安装令牌 |
| POST | `/api/v1/tools/aitable/record/update` | 安装令牌 |
| POST | `/api/v1/tools/aitable/record/delete` | 安装令牌 |
| POST | `/api/v1/maintenance/cleanup-noise` | 安装令牌 |
| GET | `/api/v1/persona` | 安装令牌 |
| PUT | `/api/v1/persona/global` | 安装令牌 |
| GET, PUT | `/api/v1/persona/conversation` | 安装令牌 |
| GET | `/api/v1/persona/conversation/messages/count` | 安装令牌 |
| GET, POST | `/api/v1/persona/conversation/generate` | 安装令牌 |
| GET | `/api/v1/persona/conversation/generate/{job_id}` | 安装令牌 |
| POST | `/api/v1/persona/conversation/generate/{job_id}/cancel` | 安装令牌 |
| POST | `/api/v1/persona/conversation/generate/{job_id}/resume` | 安装令牌 |
| GET, POST | `/api/v1/persona/bootstrap` | 安装令牌 |
| POST | `/api/v1/persona/bootstrap/apply` | 安装令牌 |
| POST | `/api/v1/memory/initialize` | 安装令牌 |
| GET | `/api/v1/events` | 查询参数 token |
| POST | `/api/v1/tools/dingtalk/message-send` | 安装令牌 |
| POST | `/api/v1/risk/evaluate` | 安装令牌 |
| POST | `/api/v1/agent/tools/call` | X-Agent-Token |
| GET, POST | `/api/v1/tasks` | 安装令牌 |
| GET | `/api/v1/tasks/{task_id}` | 安装令牌 |
| GET | `/api/v1/tasks/{task_id}/messages` | 安装令牌 |
| GET, PUT | `/api/v1/tasks/{task_id}/learning` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/deliverables` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/evidence` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/execute` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/reply` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/draft` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/approve` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/start` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/submit` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/verify` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/reject` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/cancel` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/reopen` | 安装令牌 |
| POST | `/api/v1/testing/agent-token` | 安装令牌；仅 debug 构建 |
| POST | `/api/v1/testing/agent-guard` | 安装令牌；仅 debug 构建 |

## 5. WebSocket

```text
GET /api/v1/events?token=<install-token>
```

服务端事件格式：

```json
{
  "type": "task.state.changed",
  "event_id": "uuid",
  "occurred_at": "2026-11-30T08:00:00Z",
  "data": {}
}
```

客户端映射：

```text
type        -> 事件类型
event_id    -> 事件 ID
occurred_at -> 时间
data        -> 客户端 payload
```

当前客户端已按上述字段对齐，实时事件不再依赖固定 10 秒轮询。

## 6. 关键接口说明

### 状态与权限

- `GET /api/v1/status`：服务、profile、记忆、模型、设置和 DWS 状态。
- `GET /api/v1/permissions`：完全访问状态。
- `POST /api/v1/permissions/full-access/start`：开启 30 分钟完全访问。
- `POST /api/v1/permissions/full-access/stop`：立即撤销完全访问。

### 任务

- `POST /api/v1/tasks`：创建任务。
- `GET /api/v1/tasks/{task_id}/messages`：读取任务上下文消息。
- `PUT /api/v1/tasks/{task_id}/learning`：设置消息学习策略。
- `POST /api/v1/tasks/{task_id}/deliverables`：添加交付物。
- `POST /api/v1/tasks/{task_id}/evidence`：添加证据。
- `POST /api/v1/tasks/{task_id}/verify`：验收；必须有证据，消息草稿还必须有交付物。
- 其余动作通过 `approve/start/submit/reject/cancel/reopen` 子路径执行。

### 记忆

- `POST /api/v1/memory/query`：结构化记忆查询。
- `POST /api/v1/memory/ask`：Q1-Q10 查询入口。
- `GET/POST /api/v1/memory/candidates`：查询或创建候选记忆。
- `PUT /api/v1/memory/relationships/{target_id}`：修正关系状态。
- `GET /api/v1/memory/conflicts`：查询冲突。
- `GET /api/v1/memory/conflicts/weekly`：周期冲突报告。
- `DELETE /api/v1/memory/nodes/{node_id}` / `edges/{edge_id}`：手动删除记忆。

### 备份

- `GET /api/v1/backup`：导出当前数据的明文备份。
- `GET/POST /api/v1/backups`：查询或创建加密备份。
- `POST /api/v1/backups/{file_name}/restore`：恢复加密备份。
- `DELETE /api/v1/backups/{file_name}`：手动删除备份。

### 工具与审批

- 工具写操作必须携带 `X-Approval-Id`。
- 消息发送已回读。
- 日程、待办、文档、钉盘和 AI 表格的统一回读及幂等仍待补。
- `POST /api/v1/agent/tools/call` 只允许 9 个只读工具：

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

### 调试接口

以下接口仅 debug 构建提供：

```text
POST /api/v1/testing/agent-token
POST /api/v1/testing/agent-guard
```

## 7. 目标接口但当前未实现

```text
POST  /api/v1/service/pause
POST  /api/v1/service/resume
POST  /api/v1/agents/detect
POST  /api/v1/agents/{id}/test
PATCH /api/v1/agents/{id}
GET   /api/v1/tasks/{task_id}/events
GET   /api/v1/audit/{event_id}
GET   /api/v1/storage
POST  /api/v1/storage/cache/clear
POST  /api/v1/risk/simulate
PUT   /api/v1/permissions/workspace
```

早期文档中的以下路径不是当前实现：

```text
GET    /api/v1/memory/search
GET    /api/v1/memory/inbox
POST   /api/v1/memory/{memory_id}/confirm
POST   /api/v1/memory/{memory_id}/reject
POST   /api/v1/backup/restore
```

替代关系：

- 记忆搜索使用 `POST /api/v1/memory/query`
- 记忆候选使用 `/api/v1/memory/candidates`
- 备份恢复使用 `/api/v1/backups/{file_name}/restore`

## 8. 常见错误码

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
AGENT_TOKEN_REQUIRED
AGENT_TOKEN_INVALID
AGENT_TOKEN_EXPIRED
AGENT_TOOL_NOT_ALLOWED
AGENT_DWS_TASK_FORBIDDEN
EVIDENCE_REQUIRED
INTERNAL_ERROR
```

## 9. 当前约束

- 所有业务请求默认需要安装令牌
- 状态变更由服务端状态机校验
- 客户端不直接持有 DWS Token
- 任务 ID 稳定
- 列表接口多数没有分页，单用户桌面场景可接受
- `Idempotency-Key` 尚未普遍支持
- 高风险确认和审计已接入
- 统一回读和幂等仍待补

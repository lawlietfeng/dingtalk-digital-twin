# 本地 API 契约 v1

状态：当前事实 + 目标差异
最后核对：2026-12-01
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

当前路由数量以 `crates/twin-service/src/main.rs` 的 `app()` 为准。除特别标注外，均使用安装令牌。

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
| GET, PUT | `/api/v1/auto-reply/policy` | 安装令牌 |
| GET, PUT | `/api/v1/auto-reply/profile` | 安装令牌 |
| POST | `/api/v1/auto-reply/enabled` | 安装令牌 |
| POST | `/api/v1/auto-reply/group-enabled` | 安装令牌 |
| POST | `/api/v1/auto-reply/targets` | 安装令牌 |
| POST | `/api/v1/auto-reply/conversations/{conversation_id}/pause` | 安装令牌 |
| POST | `/api/v1/auto-reply/conversations/{conversation_id}/resume` | 安装令牌 |
| PUT, DELETE | `/api/v1/auto-reply/targets/{target_id}` | 安装令牌 |
| GET | `/api/v1/auto-reply/attempts` | 安装令牌 |
| POST | `/api/v1/auto-reply/calibration/tests` | 安装令牌 |
| GET | `/api/v1/storage` | 安装令牌 |
| GET | `/api/v1/storage/search` | 安装令牌 |
| POST | `/api/v1/storage/cleanup` | 安装令牌 |
| PUT | `/api/v1/storage/media-root` | 安装令牌 |
| POST | `/api/v1/storage/split-year` | 安装令牌 |
| POST | `/api/v1/storage/export` | 安装令牌 |
| POST | `/api/v1/storage/import` | 安装令牌 |
| GET | `/api/v1/media/{object_id}` | 安装令牌 |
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
| GET | `/api/v1/persona/style-samples` | 安装令牌 |
| DELETE | `/api/v1/persona/style-samples/{sample_id}` | 安装令牌 |
| GET | `/api/v1/persona/versions` | 安装令牌 |
| POST | `/api/v1/persona/versions/{version_id}/restore` | 安装令牌 |
| GET, POST | `/api/v1/persona/conversation/generate` | 安装令牌 |
| GET | `/api/v1/persona/conversation/generate/{job_id}` | 安装令牌 |
| POST | `/api/v1/persona/conversation/generate/{job_id}/cancel` | 安装令牌 |
| POST | `/api/v1/persona/conversation/generate/{job_id}/resume` | 安装令牌 |
| GET, POST | `/api/v1/persona/bootstrap` | 安装令牌 |
| POST | `/api/v1/persona/bootstrap/apply` | 安装令牌 |
| POST | `/api/v1/persona/calibration/draft` | 安装令牌 |
| POST | `/api/v1/persona/calibration/samples` | 安装令牌 |
| GET, POST | `/api/v1/persona/simulations` | 安装令牌 |
| POST | `/api/v1/persona/simulations/scenarios` | 安装令牌 |
| GET, DELETE | `/api/v1/persona/simulations/{simulation_id}` | 安装令牌 |
| POST | `/api/v1/persona/simulations/{simulation_id}/counterparty` | 安装令牌 |
| POST | `/api/v1/persona/simulations/{simulation_id}/reply` | 安装令牌 |
| POST | `/api/v1/persona/simulations/{simulation_id}/feedback` | 安装令牌 |
| POST | `/api/v1/persona/simulations/{simulation_id}/action` | 安装令牌 |
| POST | `/api/v1/persona/simulations/{simulation_id}/diagnose` | 安装令牌 |
| POST | `/api/v1/persona/simulations/{simulation_id}/patches/apply` | 安装令牌 |
| POST | `/api/v1/persona/simulations/{simulation_id}/regression` | 安装令牌 |
| GET, PUT | `/api/v1/persona/regression-cases` | 安装令牌 |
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
| POST | `/api/v1/tasks/{task_id}/takeover` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/draft` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/approve` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/start` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/submit` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/verify` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/reject` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/cancel` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/reopen` | 安装令牌 |
| GET, PUT | `/api/v1/tasks/{task_id}/plan` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/plan/confirm` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/plan/execute` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/split` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/merge` | 安装令牌 |
| PUT | `/api/v1/tasks/{task_id}/follow-ups/{follow_up_id}` | 安装令牌 |
| POST | `/api/v1/tasks/{task_id}/follow-ups/{follow_up_id}/promote` | 安装令牌 |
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

存储迁移期间额外推送：

```json
{
  "type": "storage.migration.progress",
  "data": {
    "processed": 12,
    "total": 40,
    "bytesDone": 1048576,
    "bytesTotal": 4194304,
    "phase": "copy"
  }
}
```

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

### 自动回复

- `GET /api/v1/auto-reply/policy`：读取共享策略、当前企业白名单、校准进度和可开启状态。
- `PUT /api/v1/auto-reply/policy`：保存共享策略；开启前必须满足样本、测试和白名单门槛。
- `PUT /api/v1/auto-reply/profile`：保存当前企业的白名单和个人/群覆盖配置。
- `POST /api/v1/auto-reply/enabled`：开启或关闭自动回复总开关；默认关闭。
- `POST /api/v1/auto-reply/group-enabled`：开启或关闭群聊自动回复总开关；总开关关闭时群聊全部停止。
- `POST /api/v1/auto-reply/targets`：加入个人或群白名单。
- `PUT/DELETE /api/v1/auto-reply/targets/{target_id}`：修改单独等待时间或移出白名单。
- `POST /api/v1/auto-reply/conversations/{conversation_id}/pause`：发送失败、回读异常或反馈错误后暂停该会话。
- `POST /api/v1/auto-reply/conversations/{conversation_id}/resume`：用户确认后恢复该会话自动回复。
- `GET /api/v1/auto-reply/attempts`：读取自动回复/手动回复审计。
- `POST /api/v1/auto-reply/calibration/tests`：记录通过的模拟回复测试。

行为目标见 `docs/contracts/10-auto-reply.md`。

### 任务执行计划

- `GET /api/v1/tasks/{task_id}/plan`：读取任务的多步骤执行计划和建议工具。
- `PUT /api/v1/tasks/{task_id}/plan`：保存用户修改后的步骤、工具、参数和回读方式。
- `POST /api/v1/tasks/{task_id}/plan/confirm`：用户确认完整计划。
- `POST /api/v1/tasks/{task_id}/plan/execute`：执行已确认计划；失败停止后续步骤，不自动重试。
- `POST /api/v1/tasks/{task_id}/split`：选择部分步骤拆成新任务；源任务保留其余步骤。
- `POST /api/v1/tasks/{task_id}/merge`：把当前任务计划合并到另一个待确认任务，当前任务取消。
- `PUT /api/v1/tasks/{task_id}/follow-ups/{follow_up_id}`：更新来源任务下的跟进事项状态。
- `POST /api/v1/tasks/{task_id}/follow-ups/{follow_up_id}/promote`：把跟进事项转为正式任务。
- `POST /api/v1/tasks/{task_id}/takeover`：用户手动接管，取消待发送自动回复。

任务执行契约见 `docs/contracts/11-task-and-tools.md`。

### 我的表达校准

- `POST /api/v1/persona/bootstrap`：启动全局人设初始化。请求体包含 `conversation_limit`、`message_limit` 和 `personal_preferences`；默认值分别为 20、30、空字符串，两个数量字段必须为正整数，不自动截断。
- `GET /api/v1/persona/bootstrap`：读取初始化状态、实际读取数量、配置和个人偏好。
- `POST /api/v1/persona/bootstrap/apply`：应用已生成的全局人设草案；个人偏好作为最高优先级明确规则保留。
- `GET, PUT /api/v1/persona/conversation`：会话画像保存并返回 `conversation_name`；旧数据缺少名称时前端显示“未命名联系人”，不展示原始会话 ID。
- `POST /api/v1/persona/calibration/draft`：根据测试场景生成一条不发送的中文草稿。
- `POST /api/v1/persona/calibration/samples`：把用户确认的中文回复保存为高质量表达样本。
- `GET /api/v1/persona/style-samples`：读取高质量表达样本，可按 `conversation_id` 筛选。
- `DELETE /api/v1/persona/style-samples/{sample_id}`：删除一条高质量正例。
- `GET /api/v1/persona/versions`：读取人设版本摘要。
- `POST /api/v1/persona/versions/{version_id}/restore`：回滚到指定版本，并在回滚前保存当前快照。
- `GET, POST /api/v1/persona/simulations`：列出或创建多轮模拟。
- `POST /api/v1/persona/simulations/scenarios`：根据真实聊天上下文生成不同角度的模拟场景。
- `GET, DELETE /api/v1/persona/simulations/{simulation_id}`：读取或删除模拟记录。
- `POST /api/v1/persona/simulations/{simulation_id}/counterparty`：生成对方消息。
- `POST /api/v1/persona/simulations/{simulation_id}/reply`：生成我的回复。
- `POST /api/v1/persona/simulations/{simulation_id}/feedback`：保存逐轮反馈。
- `POST /api/v1/persona/simulations/{simulation_id}/action`：不回复、停止、继续或结束模拟。
- `POST /api/v1/persona/simulations/{simulation_id}/diagnose`：生成结构化矫正补丁。
- `POST /api/v1/persona/simulations/{simulation_id}/patches/apply`：应用选中的补丁。
- `POST /api/v1/persona/simulations/{simulation_id}/regression`：运行固定回归集。
- `GET, PUT /api/v1/persona/regression-cases`：读取或更新回归用例。
- 校准样本会计入自动回复开启门槛；草稿阶段不调用工具。

### 记忆

- `POST /api/v1/memory/query`：结构化记忆查询。
- `POST /api/v1/memory/ask`：Q1-Q10 查询入口。
- `GET/POST /api/v1/memory/candidates`：查询或创建候选记忆。
- `PUT /api/v1/memory/relationships/{target_id}`：修正关系状态。
- `GET /api/v1/memory/conflicts`：查询冲突。
- `GET /api/v1/memory/conflicts/weekly`：周期冲突报告。
- `DELETE /api/v1/memory/nodes/{node_id}` / `edges/{edge_id}`：手动删除记忆。

### 本地长期存储

- `GET /api/v1/storage`：返回当前账号 SQLCipher 主库、加密媒体、磁盘空间和迁移状态。
- `GET /api/v1/storage/search?query=`：只在当前账号内做 FTS5 全文搜索。
- `POST /api/v1/storage/cleanup`：`cache` 删除媒体缓存；`permanent` 删除媒体并标记来源已删除。
- `PUT /api/v1/storage/media-root`：阻塞式迁移媒体根目录，复制、校验、切换、清理。
- `POST /api/v1/storage/split-year`：用户确认后把指定年份历史消息移动到独立加密分库。
- `POST /api/v1/storage/export`：当前账号全量加密分卷导出，只允许本应用导入。
- `POST /api/v1/storage/import`：同账号增量合并导入。
- `GET /api/v1/media/{object_id}`：按媒体对象 ID 解密并返回当前账号媒体。

存储实现约定见 `docs/contracts/09-storage.md`。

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

# 本地 API 契约 v1

## 1. 传输

- 服务端只监听 127.0.0.1
- HTTP JSON API + WebSocket 事件流
- 默认端口随机分配，写入安装状态文件
- 所有业务 API 必须带安装令牌

## 2. 鉴权

请求头：

~~~http
Authorization: Bearer <install-token>
X-Request-Id: <uuid>
Idempotency-Key: <optional>
~~~

安全要求：

- 安装令牌保存在系统密钥库和客户端本地受保护存储
- 服务端校验来源用户和 Host
- 默认不允许局域网和公网访问
- 高风险动作需要客户端重新验证
- 错误响应不能包含 Token、Secret 或完整聊天正文

## 3. 响应信封

成功：

~~~json
{
  "ok": true,
  "data": {},
  "requestId": "uuid"
}
~~~

失败：

~~~json
{
  "ok": false,
  "error": {
    "code": "RISK_CONFIRMATION_REQUIRED",
    "message": "高风险操作需要主人确认",
    "retryable": false,
    "details": {}
  },
  "requestId": "uuid"
}
~~~

## 4. 核心接口

### 状态

~~~text
GET /api/v1/status
GET /api/v1/health
POST /api/v1/service/pause
POST /api/v1/service/resume
~~~

### Agent

~~~text
GET  /api/v1/agents
POST /api/v1/agents/detect
POST /api/v1/agents/{id}/test
PATCH /api/v1/agents/{id}
~~~

### 模型

~~~text
GET   /api/v1/model
PUT   /api/v1/model
POST  /api/v1/model/test
GET   /api/v1/model/list
~~~

### 任务

~~~text
GET  /api/v1/tasks
POST /api/v1/tasks/proposals
GET  /api/v1/tasks/{taskId}
POST /api/v1/tasks/{taskId}/approve
POST /api/v1/tasks/{taskId}/reject
POST /api/v1/tasks/{taskId}/cancel
POST /api/v1/tasks/{taskId}/verify
GET  /api/v1/tasks/{taskId}/events
~~~

### 记忆

~~~text
GET  /api/v1/memory/search?q=
GET  /api/v1/memory/inbox
POST /api/v1/memory/{memoryId}/confirm
POST /api/v1/memory/{memoryId}/reject
POST /api/v1/memory/conflicts/{conflictId}/resolve
GET  /api/v1/memory/graph?root=
~~~

### 风险

~~~text
GET  /api/v1/risk/rules
POST /api/v1/risk/rules
PATCH /api/v1/risk/rules/{ruleId}
DELETE /api/v1/risk/rules/{ruleId}
POST /api/v1/risk/analyze
POST /api/v1/risk/simulate
~~~

### 权限

~~~text
GET  /api/v1/permissions
PUT  /api/v1/permissions/workspace
POST /api/v1/permissions/full-access/start
POST /api/v1/permissions/full-access/stop
~~~

### 审计和设置

~~~text
GET  /api/v1/audit
GET  /api/v1/audit/{eventId}
GET  /api/v1/storage
POST /api/v1/storage/cache/clear
POST /api/v1/backup
POST /api/v1/backup/restore
GET  /api/v1/settings
PATCH /api/v1/settings
~~~

## 5. WebSocket

连接：

~~~text
GET /api/v1/events?token=<install-token>
~~~

事件类型：

~~~text
service.status.changed
dws.connection.changed
task.proposal.created
task.state.changed
approval.required
message.send.unknown
memory.candidate.created
memory.conflict.created
risk.rule.changed
audit.event.created
~~~

事件信封：

~~~json
{
  "type": "task.state.changed",
  "eventId": "uuid",
  "occurredAt": "2026-11-25T21:30:00+08:00",
  "data": {}
}
~~~

## 6. 错误码

~~~text
UNAUTHORIZED
FORBIDDEN
NOT_FOUND
VALIDATION_ERROR
CONFLICT
RISK_CONFIRMATION_REQUIRED
FULL_ACCESS_REQUIRED
DWS_AUTH_REQUIRED
DWS_PERMISSION_DENIED
AGENT_UNAVAILABLE
AGENT_CAPABILITY_MISMATCH
MODEL_UNAVAILABLE
TASK_STATE_INVALID
DELIVERY_UNKNOWN
RATE_LIMITED
INTERNAL_ERROR
~~~

## 7. 约束

- 所有写请求必须支持 Idempotency-Key
- 状态变更必须由服务端状态机校验
- 客户端不能直接传 DWS Token
- 服务端返回的 ID 必须稳定
- 列表接口必须有分页
- 所有高风险确认必须包含对象、动作、风险原因和有效期
- API 版本不兼容时拒绝启动客户端，不允许静默降级

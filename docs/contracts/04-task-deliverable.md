# 任务与交付物契约 v1

状态：当前事实 + 目标差异
最后核对：2026-11-30
事实来源：`crates/twin-core/src/lib.rs`、`crates/twin-service/src/main.rs`

## 1. 状态机

```text
proposed
-> awaiting_owner
-> queued
-> running
-> blocked
-> awaiting_review
-> completed
-> failed
-> canceled
```

当前允许的关键转换：

- `proposed -> awaiting_owner | canceled`
- `awaiting_owner -> queued | failed | canceled`
- `queued -> running | canceled`
- `running -> blocked | awaiting_review | failed | canceled`
- `blocked -> awaiting_owner | running | failed | canceled`
- `awaiting_review -> completed | running | failed | canceled`
- `completed -> awaiting_review`

规则：

- 同事聊天只能产生提案。
- 主人批准后才能排队执行。
- 未通过验收不能完成。
- 消息草稿验收必须有交付物和证据。
- 其他任务至少必须有证据。
- 失败不自动重试。
- 取消时保留工作区和现场数据。
- 状态变化和关键动作写入审计。

## 2. Task 实际字段

实际 API wire format 使用 `snake_case`：

```json
{
  "task_id": "uuid",
  "title": "处理来自 Alice 的消息",
  "objective": "确认交付时间",
  "state": "awaiting_owner",
  "deliverable_type": "message_draft",
  "risk_level": "l1",
  "requester_id": "alice",
  "owner_id": "person:owner",
  "metadata": {},
  "deliverables": [],
  "evidence": [],
  "created_at": "2026-11-30T08:00:00Z",
  "updated_at": "2026-11-30T08:01:00Z"
}
```

`deliverable_type` 当前枚举：

```text
code_branch
document_version
ai_table_change_set
calendar_change
todo_change
message_draft
report
presentation
spreadsheet
```

`risk_level` 当前枚举：

```text
l0
l1
l2
l3
l4
```

## 3. Deliverable

实际结构：

```json
{
  "deliverable_id": "uuid",
  "task_id": "uuid",
  "deliverable_type": "message_draft",
  "version": 1,
  "status": "ready",
  "summary": "已生成回复草稿",
  "location": {
    "kind": "task_metadata",
    "field": "draft"
  },
  "created_at": "2026-11-30T08:02:00Z"
}
```

接口：

```text
POST /api/v1/tasks/{task_id}/deliverables
```

当前能力：

- 持久化在任务的 `deliverables` 数组中
- 支持版本号字段
- 支持任意 `location` JSON
- 消息草稿必须存在交付物才能验收

尚未统一：

- 文档版本 diff
- AI 表格变更集回滚
- 代码分支独立恢复
- 跨版本比较和回滚 API

## 4. Evidence

实际结构：

```json
{
  "evidence_id": "uuid",
  "task_id": "uuid",
  "deliverable_id": null,
  "kind": "test_result",
  "summary": "109 tests passed",
  "source": "codex",
  "payload_ref": "evidence/test-result.json",
  "created_at": "2026-11-30T08:03:00Z"
}
```

接口：

```text
POST /api/v1/tasks/{task_id}/evidence
```

常见证据类型：

```text
test_result
diff_summary
message_readback
document_diff
ai_table_diff
calendar_readback
todo_readback
risk_report
screenshot
log_excerpt
```

当前能力：

- 持久化在任务的 `evidence` 数组中
- 消息发送会自动写回读证据
- Agent 完成时会采集 diff、测试结果和最终消息证据
- 没有证据时 `POST /api/v1/tasks/{task_id}/verify` 返回 `EVIDENCE_REQUIRED`

## 5. Approval

实际审批记录：

```json
{
  "approval_id": "uuid",
  "task_id": "task-id-or-null",
  "tool": "dingtalk.calendar.create",
  "object": "calendar:new",
  "payload_hash": "sha256",
  "risk_level": "L2",
  "status": "pending",
  "created_at": "2026-11-30T08:04:00Z",
  "expires_at": "2026-11-30T08:14:00Z",
  "approved_at": null,
  "rejected_at": null,
  "used_at": null
}
```

规则：

- 10 分钟有效
- 绑定工具、对象和规范化参数哈希
- 一次性消费
- 状态包括 `pending / approved / rejected / expired / used`
- 写工具调用必须带 `X-Approval-Id`

接口：

```text
GET  /api/v1/approvals
POST /api/v1/approvals
POST /api/v1/approvals/{approval_id}/approve
POST /api/v1/approvals/{approval_id}/reject
```

## 6. Audit

审计使用 `audit.jsonl` 追加写入。

实际字段：

```json
{
  "audit_id": "uuid",
  "occurred_at": "2026-11-30T08:05:00Z",
  "task_id": null,
  "tool": "dingtalk.todo.create",
  "object": "todo:new",
  "risk_level": "L2",
  "approval_id": "uuid",
  "status": "succeeded",
  "summary": "待办创建成功",
  "payload_hash": "sha256",
  "error": null
}
```

接口：

```text
GET /api/v1/audit
```

尚未实现：

```text
GET /api/v1/audit/{event_id}
```

## 7. 验收门禁

当前验收条件：

- 任务处于 `awaiting_review`
- 至少有一条证据
- `deliverable_type = message_draft` 时至少有一个交付物
- 状态机允许 `awaiting_review -> completed`
- 验收动作写入审计

不能因为 Agent 返回“完成”就直接完成任务。

## 8. 持久化

- 任务、交付物和证据保存在账号目录的 `tasks.json`
- 审批保存在 `approvals.json`
- 审计保存在 `audit.jsonl`
- 备份包含任务、审批和审计
- 恢复前会生成当前数据快照

## 9. 与早期目标契约的差异

早期示例使用 `camelCase`，当前实际接口使用 `snake_case`。

尚未统一实现的目标能力：

- 通用交付物版本比较
- 通用回滚 API
- 审批类型和风险规则 ID 的完整快照
- 单条审计详情 API
- 所有写工具统一 `delivery_unknown`
- 所有写接口统一 `Idempotency-Key`

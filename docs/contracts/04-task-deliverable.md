# 任务与交付物契约 v1

> 状态：目标契约。当前 Task 只有状态机、metadata 和基础存储；Deliverable、Evidence、Approval 和审计尚未持久化。字段命名以实际 Rust serde 输出为准（当前为 snake_case）。审计默认永久保留，不自动删除。

## 1. 状态机

~~~text
proposed
-> awaiting_owner
-> queued
-> running
-> blocked
-> awaiting_review
-> completed
-> failed
-> canceled
~~~

规则：

- 同事聊天只能产生 proposed
- 主人批准后才能进入 queued
- 高风险动作可回到 awaiting_owner
- 失败不自动重试
- 没有主人验收不能 completed
- 中断后保存现场并等待主人
- 每次状态变化写审计

## 2. Task

~~~json
{
  "taskId": "T-20261125-001",
  "type": "development",
  "state": "awaiting_owner",
  "requester": {
    "kind": "colleague",
    "personId": "person-mo",
    "displayName": "mo"
  },
  "owner": {
    "kind": "owner",
    "personId": "person-lawliet"
  },
  "title": "修复登录接口空指针异常",
  "objective": "定位并修复空指针异常，补充测试",
  "deliverableType": "code_branch",
  "riskLevel": "medium",
  "visibility": "owner_only",
  "createdAt": "2026-11-25T21:30:00+08:00",
  "updatedAt": "2026-11-25T21:30:00+08:00"
}
~~~

## 3. TaskProposal

提案必须包含：

- 谁提出
- 想做什么
- 涉及的产品/项目
- 建议交付物
- 建议 Agent
- 风险等级
- 所需权限
- 建议回复
- 置信度

提案只给主人，不直接给同事展示内部审批过程。

## 4. Deliverable

~~~json
{
  "deliverableId": "D-20261125-001",
  "taskId": "T-20261125-001",
  "type": "code_branch",
  "version": 1,
  "status": "draft",
  "location": {
    "kind": "git_branch",
    "repository": "project-atlas",
    "branch": "fix/login-null-pointer",
    "baseBranch": "main"
  },
  "summary": "修复登录接口空指针并补充 12 个测试",
  "createdAt": "2026-11-25T21:45:00+08:00"
}
~~~

类型：

~~~text
code_branch
document_version
ai_table_change_set
calendar_change
todo_change
message_draft
report
presentation
spreadsheet
~~~

## 5. Evidence

~~~json
{
  "evidenceId": "E-20261125-001",
  "taskId": "T-20261125-001",
  "deliverableId": "D-20261125-001",
  "kind": "test_result",
  "summary": "12 tests passed",
  "source": "codex",
  "payloadRef": "evidence/test-result.json",
  "createdAt": "2026-11-25T21:45:00+08:00"
}
~~~

证据类型：

- test_result
- diff_summary
- message_readback
- document_diff
- ai_table_diff
- calendar_readback
- todo_readback
- risk_report
- screenshot
- log_excerpt

## 6. Approval

~~~json
{
  "approvalId": "A-20261125-001",
  "taskId": "T-20261125-001",
  "approvalType": "owner_confirm",
  "status": "pending",
  "riskRuleIds": ["risk.commitment"],
  "requestedAt": "2026-11-25T21:31:00+08:00",
  "expiresAt": "2026-11-25T22:31:00+08:00"
}
~~~

## 7. FailureReport

~~~json
{
  "taskId": "T-20261125-001",
  "failedAt": "2026-11-25T21:40:00+08:00",
  "stage": "test",
  "errorCode": "AGENT_PROCESS_CRASHED",
  "retryable": false,
  "workspacePreserved": true,
  "logsRef": "logs/task-001.log",
  "nextAction": "owner_takeover"
}
~~~

## 8. 验收

任务完成条件：

- 交付物存在
- 证据完整
- 风险说明存在
- 主人明确验收
- 审计写入成功

不能因为 Agent 返回“完成”就自动完成。

## 9. 版本和回滚

交付物必须版本化：

- 文档生成新版本和 diff
- AI 表格生成变更集
- 代码保留独立分支和 commit
- 消息保留草稿和发送记录
- 每次验收记录版本号
- 支持回滚到上一个已验收版本

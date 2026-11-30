# Tool Gateway 契约 v1

状态：当前事实 + 目标差异
最后核对：2026-11-30

当前已覆盖消息、文档、钉盘、AI 表格、日程和待办基础工具；审批和审计已接入；主人 / Agent 令牌隔离和 Agent 只读网关已完成；令牌绑定任务、工具范围和有效期。统一回读和幂等仍待补。

## 1. 目标

Tool Gateway 是 Agent 和 DWS 之间唯一允许的执行通道。

它负责：

- 工具定义
- 输入校验
- 权限判断
- 风险判断
- 幂等控制
- DWS 调用
- 回读验证
- 审计记录

Agent 不能直接执行 DWS CLI，也不能持有 DWS Token。

当前未做系统账户级隔离：Codex 在本机工作区以当前用户运行，理论上可读取同用户数据或通过绝对路径调用 DWS。已通过环境清理、PATH shim、流式命令检测、进程树终止、任务派发拦截和审计降低风险；主人已接受剩余风险。

## 1.1 当前实现状态

已接入：

- 消息发送
- 文档读取 / 新建 / 更新
- 钉盘列表 / 上传 / 下载
- AI 表格 Base 列表、记录新增 / 更新 / 删除
- 日程读取 / 创建 / 改期 / 取消
- 待办读取 / 创建 / 更新 / 完成 / 删除
- 写操作审批和审计

未接入：

- 消息搜索、消息读取、回复、撤回、标记未读
- 文档搜索、版本保存 / 版本列表
- AI 表格 table list、record query

当前缺口：

- 审批和审计已接入
- 主人 / Agent 令牌隔离已完成；令牌绑定任务、工具范围和 65 分钟有效期
- Agent 只读工具网关已接入 9 个只读工具，写工具返回 `AGENT_TOOL_NOT_ALLOWED`
- 幂等键尚未普遍支持
- 部分工具的统一回读仍待补
- Agent 直接调用 DWS CLI 已被环境清理、PATH shim 和流式命令检测拦截并审计；DWS CLI 任务在派发前被拒绝；系统账户隔离按主人决定不做，接受残余风险

## 1.2 写确认规则（当前）

| 场景 | 规则 |
|---|---|
| 外部聊天触发的写操作 | 一律主人确认 |
| 主人明确指令的 L0/L1 | 可按已启用规则自动执行 |
| L2 及以上 | 一律主人确认 |
| L3 | 转主人并重新验证 |
| L4 | 禁止执行 |

确认要求：

- 10 分钟有效
- 绑定任务、工具、对象和参数哈希
- 一次性使用
- 写操作必须带 `X-Approval-Id`
- `Idempotency-Key` 尚未普遍实现
- 消息发送已回读；其他工具统一回读待补
- 确认、执行、回读和结果写入审计
- Agent 令牌按任务签发，不能读取主人安装令牌
## 2. 调用信封

~~~json
{
  "requestId": "uuid",
  "taskId": "T-20261125-001",
  "actor": {
    "kind": "owner",
    "userId": "owner-user-id"
  },
  "tool": "dingtalk.message.send",
  "arguments": {},
  "idempotencyKey": "uuid",
  "confirmationId": null
}
~~~

## 3. 工具定义

每个工具必须包含：

~~~json
{
  "name": "dingtalk.message.send",
  "version": 1,
  "description": "以主人身份发送单聊或群聊消息",
  "effect": "write",
  "risk": "medium",
  "confirmation": "user_required",
  "idempotency": "idempotent_with_key",
  "scopes": ["im:message:send"],
  "inputSchema": {},
  "outputSchema": {}
}
~~~

## 4. 第一批工具

### 消息

~~~text
dingtalk.message.search
dingtalk.message.read
dingtalk.message.send
dingtalk.message.reply
dingtalk.message.send_status
dingtalk.message.mark_read
dingtalk.message.mark_unread
dingtalk.message.clear_red_point
dingtalk.message.recall
~~~

### 日历

~~~text
dingtalk.calendar.today
dingtalk.calendar.agenda
dingtalk.calendar.create
dingtalk.calendar.update
dingtalk.calendar.cancel
dingtalk.calendar.freebusy
~~~

### 待办

~~~text
dingtalk.todo.list
dingtalk.todo.get
dingtalk.todo.create
dingtalk.todo.update
dingtalk.todo.complete
dingtalk.todo.delete
~~~

### 文档和云盘

~~~text
dingtalk.doc.search
dingtalk.doc.read
dingtalk.doc.create
dingtalk.doc.update
dingtalk.doc.version_save
dingtalk.doc.version_list
dingtalk.drive.list
dingtalk.drive.upload
dingtalk.drive.download
~~~

### AI 表格

~~~text
dingtalk.aitable.base_list
dingtalk.aitable.table_list
dingtalk.aitable.record_query
dingtalk.aitable.record_create
dingtalk.aitable.record_update
dingtalk.aitable.record_delete
~~~

## 5. 权限判断顺序

~~~text
1. 调用者身份
2. 任务是否存在且已批准
3. 能力包是否允许
4. 对象范围是否允许
5. 风险规则
6. 是否需要主人确认
7. 执行
8. 回读
9. 审计
~~~

规则优先级：

~~~text
系统硬边界
> 企业策略
> 用户策略
> 联系人/群规则
> AI 风险判断
~~~

## 6. 对象范围

每个工具调用必须解析出对象：

- 联系人 userId/openDingTalkId
- 群 openConversationId
- 文档 nodeId
- 云盘 nodeId
- AI Base/Table/Record ID
- 日程 eventId
- 待办 taskId

禁止使用展示名作为最终执行目标。

姓名只能用于解析，最终必须落到稳定 ID。

## 7. 幂等和回读

写操作：

- 必须有 idempotencyKey
- 相同 key 在 24 小时内不得重复执行
- 执行后必须尽量回读
- 无法回读时返回 delivery_unknown
- 不自动重发

消息回读状态：

~~~text
submitted
accepted
verified
delivery_unknown
failed
~~~

## 8. ID 映射

DWS 不同产品可能使用不同 ID 命名空间。

已观察：

~~~text
DWS 身份 userId：1665005036126284358
待办执行人内部 ID：406458536
~~~

因此必须维护：

~~~text
canonicalPersonId
dwsUserId
openDingTalkId
todoUserId
aisearchActorId
~~~

映射必须有来源和时间，不能按姓名猜测。

## 9. 审计

每次调用记录：

- requestId
- taskId
- tool
- actor
- object IDs
- risk rule
- confirmation
- start/end time
- result status
- readback evidence
- error code

不默认保存完整聊天正文。

## 10. 失败语义

~~~text
validation_error
permission_denied
confirmation_required
dws_auth_required
dws_permission_denied
delivery_unknown
not_found
conflict
rate_limited
internal_error
~~~

可重试性必须由工具声明，Agent 不得自行猜测。

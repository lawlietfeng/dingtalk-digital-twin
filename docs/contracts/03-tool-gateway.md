# Tool Gateway 契约 v1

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

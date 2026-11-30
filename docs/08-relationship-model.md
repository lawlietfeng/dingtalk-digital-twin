# 关系模型 v2（P0）

状态：当前事实
最后核对：2026-11-30

## 状态

P0 已落地。当前实现使用本地快照保存关系状态，不依赖新的图数据库表结构。关系模型已有单元测试覆盖。

## 目标

关系图不只描述“我认识谁”，还要支持：

- 其他人之间的共同群、群成员关系
- “我对他”和“他对我”的双向关系状态
- 分身回复时的称呼、语气、解释详细度和承诺谨慎度
- 回复 prompt 注入“我对他”的关系状态和证据
- 相关人排序和关系证据展示

## 当前数据

每次重新读取会话时生成：

```text
Person - direct_message -> Person/Group
Person - member_of -> Group
Person - shared_group_with -> Person
```

关系状态只固化有直接互动证据的人：

- 有单聊记录的人
- 主人手动修正过的人
- 有风格反馈的人
- 主人手动修正过的群内覆盖

只有共同群、没有单聊的人不生成持久化状态；查询时按通用同事处理。这样避免为几百个弱关系写入大量默认值。

关系状态保存在 `memory.json` 的 `relationship_states` 字段：

```json
{
  "observer_id": "person:owner",
  "target_id": "person:xxx",
  "context_id": "global",
  "dimensions": {
    "closeness": 0.62,
    "trust": 0.5,
    "warmth": 0.55,
    "friction": 0.1,
    "formality": 0.45,
    "commitment_caution": 0.65,
    "disclosure_boundary": "work_and_limited_personal",
    "address_form": "你"
  },
  "confidence": 0.5,
  "status": "active",
  "sources": ["dws.chat-list", "dws.group-members"],
  "evidence": ["与本人有单聊", "共同群 3 个：..."],
  "method": "structural_behavior"
}
```

## 数据来源

- `chat +chat-list`：单聊、群聊、最近活跃
- `chat +chat-messages`：识别单聊真正对端，并提取最近 10 条行为信号
- `chat +chat-members-list`：群成员
- 单聊行为：消息数、双方占比、平均回复时间、平均消息长度、发起方、表情数量
- 群聊只使用共同群数量；不额外读取群消息做态度推断

原实现会额外读取最近 20 个群的最近 20 条消息，统计 @ 和群消息数。该数据信号弱、读取有频率限制，已移除。

## 关系状态规则

- “我对他”和“他对我”都只对有单聊证据的人生成
- “他对我”是推断，状态固定为 `candidate`，置信度低于“我对他”
- `confidence < 0.5` 视为未知，不改变回复行为
- 新单聊关系初始置信度 0.5，有更多共同群和稳定行为后最高到 0.82
- 主人手动修正后置信度提升到 0.9，方法标记为 `owner_corrected`
- 刷新会话时保留主人修正和风格反馈，不会被重建覆盖

## 影响边界

- 默认影响：称呼、语气、解释详细度、承诺谨慎度
- 高置信度才影响：是否私聊、是否 @ 人、是否升级
- 永远不影响：事实判断、授权范围、安全边界

## 手动修正

```text
PUT /api/v1/memory/relationships/{target_id}
```

请求示例：

```json
{
  "dimensions": {
    "trust": 0.91,
    "closeness": 0.8,
    "friction": 0.2,
    "commitment_caution": 0.9,
    "address_form": "您"
  },
  "note": "最近项目有摩擦"
}
```

修正后：

- `status = confirmed`
- `confidence = 0.9`
- `sources` 增加 `owner-correction`
- `evidence` 增加 `主人手动修正` 和备注

## 两层关系

关系分两层：

- 全局关系：跨会话的稳定基线，`context_id = "global"`
- 群内关系：某个群里的覆盖，`context_id = "group:<conversation_id>"`

解析规则：

1. 群聊回复优先使用该群的群内覆盖；任务详情会显示本次草稿用了哪一层
2. 群内覆盖不存在或置信度低于 0.5 时，回退全局关系
3. 单聊始终使用全局关系
4. 群内覆盖不参与 Q4、关系待确认等全局排序

Memory 页面的人员关系卡可以选择“全局关系”或某个共同群，并单独修正该群的关系。修正后状态为 `confirmed`，刷新会话不会丢失。

群内覆盖只在主人手动修正时生成，不会为每个群自动复制一份。

## 像 / 不像反馈

- 接口：`POST /api/v1/memory/relationship-feedback`
- 反馈保存到 `relationship_feedback.json`
- 累计到关系状态的 `style_feedback.like` / `not_like`
- 风格置信度：`(like + 1) / (like + not_like + 2)`
- 转为 prompt 权重：`>=70%` 高，`<=40%` 低，其余中
- 反馈摘要：`GET /api/v1/memory/relationship-feedback/summary`
- 趋势对比：近 7 天 / 前 7 天，每个窗口至少 5 条才给结论，否则返回 `insufficient`

## 关系待确认

```text
GET /api/v1/memory/relationships/review
```

列出以下关系：

- 有单聊证据的低置信关系
- 多次反馈“不像”
- 摩擦偏高

最多返回 50 条。

## 当前限制

- 已支持全局和群两层；项目级关系覆盖尚未实现
- 行为信号只来自单聊最近 10 条
- 群聊只使用共同群数量，不理解群内互动
- A-B 态度画像未生成，当前只有 A-B 共同群关系

## 可选增强

1. 接入真实项目数据后再增加项目级关系覆盖
2. 根据真实使用反馈校准 Q4/Q5/Q6 排序和置信度阈值

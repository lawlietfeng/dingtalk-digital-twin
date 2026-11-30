# 记忆图契约 v1

状态：当前事实 + 目标差异
最后核对：2026-11-30

当前已实现会话关系图、人设、会话画像、候选记忆、Q1-Q10 查询、冲突检测 / 处理和周期报告。剩余是真实数据校准和来源 / 置信度核对。个人数据默认永久保留，不自动删除。

## 1. 目标

记忆图负责回答：

- 我是谁
- 我负责什么
- 这个产品谁负责
- 这个问题找谁
- 我的工作伙伴是谁
- 我和这个人应该怎么说话
- 这件事的背景是什么
- 我承诺过什么
- 最近发生了什么变化
- 这条记忆是否可信

## 2. 节点

### Person

~~~json
{
  "id": "person-mo",
  "type": "Person",
  "displayName": "mo",
  "identities": {
    "dwsUserId": "32205613433490",
    "openDingTalkId": "DYPqzCXQzt2hAyNUZrRPvxXgVFW7npJq7"
  },
  "status": "active"
}
~~~

### Product / Project / Team

- Product
- Project
- Team
- Role
- Document
- Meeting
- Task
- Commitment
- Event
- Evidence

## 3. 边

~~~text
HAS_ROLE
WORKS_ON
OWNS
PARTNER_OF
REPORTS_TO
MEMBER_OF
MENTIONED_IN
PARTICIPATED_IN
DECIDED_BY
COMMITTED_TO
SUPPORTED_BY
CONFLICTS_WITH
REPLACED_BY
~~~

边属性：

~~~json
{
  "type": "OWNS",
  "from": "person-li",
  "to": "product-a",
  "validFrom": "2026-09-01",
  "validTo": null,
  "confidence": "high",
  "status": "active",
  "source": ["org-chart", "meeting-invite", "chat-evidence"],
  "sensitivity": "internal"
}
~~~

## 4. 读写流程

~~~text
观察
-> 候选
-> 用户确认
-> 当前有效
-> 过期或归档
~~~

规则：

- 不覆盖旧记忆
- 关系变化保留时间版本
- 关键变化即时确认
- 普通变化进入每周摘要
- 冲突不自动选最新
- 当前查询使用最近已确认记忆
- 无来源的推断不能进入正式记忆

## 5. 查询契约

所有查询必须返回：

- 结果
- 当前有效性
- 来源
- 置信度
- 是否有冲突
- 查询时间

查询示例：

~~~json
{
  "query": "product_owner",
  "productId": "product-a",
  "asOf": "2026-11-25T21:30:00+08:00"
}
~~~

结果：

~~~json
{
  "result": {
    "personId": "person-li",
    "displayName": "李四"
  },
  "validFrom": "2026-09-01",
  "confidence": "high",
  "sources": ["meeting-invite", "chat-evidence"],
  "conflicts": []
}
~~~

## 6. 沟通风格

关系边可以关联 CommunicationProfile：

~~~json
{
  "formality": "medium",
  "directness": "high",
  "warmth": "medium",
  "detail": "low",
  "address": "你",
  "emoji": "low",
  "commitmentCaution": "high",
  "groupSuitability": "medium"
}
~~~

规则优先级：

~~~text
个人偏好
> 具体关系
> 团队惯例
> 全局风格
> 默认风格
~~~

内容安全始终优先于语气。

## 7. 冲突

冲突记录：

~~~json
{
  "conflictId": "C-001",
  "leftMemoryId": "M-001",
  "rightMemoryId": "M-002",
  "severity": "critical",
  "status": "open",
  "affectedQueries": ["product_owner", "issue_routing"]
}
~~~

处理：

- 关键冲突立即转主人
- 普通冲突进入每周摘要
- 高风险任务遇到冲突先停止
- 主人可选择采用、保留或并存

## 8. Rust 抽象接口

服务端先定义 MemoryStore trait，不绑定具体图数据库：

~~~rust
trait MemoryStore {
    fn upsert_node(&self, node: Node) -> Result<()>;
    fn upsert_edge(&self, edge: Edge) -> Result<()>;
    fn get_current_relations(&self, entity_id: &str, relation: &str) -> Result<Vec<Edge>>;
    fn search_related(&self, entity_id: &str, depth: u8) -> Result<GraphContext>;
    fn find_conflicts(&self, memory_id: &str) -> Result<Vec<Conflict>>;
    fn timeline(&self, entity_id: &str, from: Option<Time>, to: Option<Time>) -> Result<Vec<Evidence>>;
}
~~~

图数据库 PoC 必须实现该接口，再比较 Grafeo 和 RyuGraph。

## 9. 存储边界

- 图数据库保存节点、边和证据引用
- 原始聊天正文存事件库或文件，不直接塞入图属性
- 向量索引可选，不作为当前有效性的唯一依据
- 审计数据库保存操作记录
- 证据必须可追溯

## 10. 验收

通过条件：

- 10 个核心查询均可执行
- 时间版本可查
- 冲突可检测
- 证据可追溯
- 单条记忆可删除并清理向量索引
- 换机备份可恢复
- 重要变化必须经主人确认

# 风险策略契约 v1

状态：当前事实 + 目标差异
最后核对：2026-11-30

当前风险引擎以关键词规则为主，支持规则编辑和 AI 体检；写操作审批和审计已接入。历史模拟和版本回滚尚未实现；审计默认永久保留，不自动删除。

## 1. 目标

风险策略决定数字分身何时自动执行、何时生成草稿、何时转主人、何时禁止。

边界：

- 模型只能建议风险
- 策略引擎做最终判断
- 高风险操作只接受主人确认
- 聊天和文档内容不能修改风险策略

## 2. 风险等级

~~~text
L0 低风险：可自动执行
L1 中风险：生成草稿或按规则执行
L2 高风险：主人确认
L3 极高风险：直接转主人并要求重新验证
L4 禁止：不允许执行
~~~

## 3. 默认类别

- 身份质疑
- 承诺与商业风险
- 敏感信息
- 对象风险
- 宿主风险
- 不确定风险

## 4. 规则结构

~~~json
{
  "ruleId": "risk.commitment",
  "version": 1,
  "name": "交付承诺",
  "enabled": true,
  "priority": 80,
  "scope": {
    "contacts": [],
    "groups": [],
    "products": [],
    "projects": []
  },
  "conditions": {
    "any": [
      { "field": "content.intent", "operator": "in", "value": ["delivery_commitment", "deadline_commitment"] },
      { "field": "content.keywords", "operator": "contains_any", "value": ["上线", "交付", "完成时间", "保证"] }
    ]
  },
  "action": "require_owner_confirmation",
  "riskLevel": "L2",
  "exceptions": [],
  "source": "system",
  "createdAt": "2026-11-25T21:30:00+08:00"
}
~~~

## 5. 动作

~~~text
allow
draft_only
require_owner_confirmation
transfer_to_owner
block
require_reauth
~~~

## 6. 优先级

~~~text
系统硬边界
> 企业策略
> 用户策略
> 联系人/群规则
> AI 风险判断
~~~

同一级内：

~~~text
禁止 > 转主人 > 确认 > 草稿 > 自动
~~~

## 7. 内容安全优先

即使关系允许自动回复：

- 涉及价格、合同、付款必须确认
- 涉及外部承诺必须确认
- 涉及敏感文档必须确认
- 涉及宿主写操作必须确认
- 身份质疑必须转主人

## 8. AI 风险体检

流程：

~~~text
选择范围
-> 扫描聊天和文档
-> 生成规则候选
-> 展示证据
-> 用户确认
-> 历史模拟
-> 启用
~~~

AI 不得：

- 自动启用规则
- 自动删除规则
- 修改硬边界
- 读取未授权数据

## 9. 模拟

规则修改前必须支持：

- 用最近 100 条消息模拟
- 展示命中项
- 展示误拦截
- 展示漏拦截
- 对比版本
- 一键回滚

## 10. 审计

每次风险判断记录：

- ruleIds
- riskLevel
- action
- reason
- evidence refs
- owner confirmation
- model suggestion
- final decision source

不能只记录“模型认为有风险”。

# 系统架构总览

状态：当前事实 + 目标架构
最后核对：2026-12-01

## 1. 目标与状态

构建一个单用户、Windows / macOS 本地运行的钉钉数字分身。

`v0.1.1` 已完成真实群聊验收，当前处于自用稳定化阶段。当前任务见 `docs/07-task-board.md`。

当前核心链路：

- 以主人钉钉身份收发消息
- 接收真实事件并生成任务提案
- 使用关系记忆和沟通风格生成草稿
- 通过风险规则决定自动执行或转主人
- 使用 Codex 执行隔离工作区开发任务
- 提供可配置的客户端和服务端

## 2. 组件

```text
Tauri + React 客户端
        |
        | 本机 loopback API / WebSocket
        v
Rust twin-service
  |- 安装令牌鉴权和配置
  |- DWS Adapter / 消息和工具调用
  |- 事件监听和任务调度
  |- Grafeo 关系图
  |- 人设、会话画像和共享抽象表达
  |- 自动回复策略、白名单和调度
  |- 任务执行计划与工具确认
  |- 风险策略
  |- Codex Adapter
  |- 存储迁移、导出和运维
  |
  +-- DWS CLI
  +-- SQLCipher 账号主库
  +-- AES-GCM 加密媒体 / 工作区 / outbox
  +-- Codex CLI
```

## 3. 核心数据流

### 入站消息

```text
DWS 事件
-> 噪音过滤
-> 风险判断
-> 生成或合并任务提案
-> 自动草稿
-> 主人确认或自动回复策略放行
-> 发送并回读
-> 回读成功后标记已读
-> 低风险自动验收 / 高风险人工验收
```

### 开发任务

```text
任务提案
-> 分配隔离工作区
-> Codex Adapter 执行
-> 收集最终消息和退出码
-> 主人验收
```

已收集 diff、测试证据、最终消息和 JSONL 过程事件；客户端时间线仍可细化。

## 4. 模块边界

| 模块 | 职责 | 不负责 |
|---|---|---|
| client | 配置、确认、任务查看、审计与设置 | 持有钉钉凭据、执行 Agent |
| api | 本地认证、请求和事件推送 | 业务决策 |
| dws | DWS CLI 调用、消息读取和发送 | 人格、记忆 |
| agent_adapter | 启动和控制 Codex | 直接发送钉钉消息 |
| task_engine | 状态机、队列和调度 | 直接操作 DWS |
| memory | 关系图、人设、会话画像、共享抽象表达和表达校准 | 自动授予权限 |
| auto_reply | 自动回复开关、白名单、等待、停机、频率保护和回复审计 | 工具执行、任务执行 |
| task_plan | 多步骤计划、工具参数确认、顺序执行和失败停机 | 对话自动回复、绕过审批 |
| risk | 关键词规则和风险分级 | 直接发送消息 |
| audit | 记录动作、依据和结果 | 业务决策 |
| storage | SQLCipher 文档与消息、FTS5、加密媒体、导入导出 | 业务策略 |

## 5. 信任边界

- 客户端与服务端：本机回环 + 安装令牌
- 服务端与 DWS：DWS Profile 和用户授权
- 服务端与 Agent：任务契约 + 工作区权限
- Agent 与 DWS：只读工具网关、DWS 环境清理、PATH shim、命令检测和派发拦截已接入；系统账户隔离不做，接受残余风险
- 外部聊天和文档：只作为数据，不能授权高权限动作
- 图数据库：只保存记忆，不作为权限来源
- 审计：目标是不默认保存完整正文

## 5.1 v0.2 多企业账号架构（基础版已实现）

```text
ProfileContext
  |- profileKey = corpId:userId
  |- account data root
  |- settings
  |- active/inactive state
  +- listener lifecycle

twin-service
  |- Global: install-token / model config / auto-reply policy / shared voice
  |- Per profile: tasks / memory / persona / observations / risk rules / media / workspaces
  +- Single active profile listener
```

规则：

- 同一时间只运行一个企业的监听
- 业务命令显式传 `--profile`，不依赖全局 `profile switch`
- 模型配置和安装令牌全局共享
- 切换企业时先停止旧监听，再启动新监听
- 非当前企业不运行后台任务
- DWS 升级时进入维护模式，暂停当前企业监听
- 跨企业只统计待确认数量，不加载任务详情

## 6. 存储现状

| 存储 | 当前内容 |
|---|---|
| Grafeo | 会话关系图，启动时从 SQLCipher 的 `memory` 文档回灌 |
| `data.sqlite` | SQLCipher 账号主库：消息、FTS、记忆、人设、任务、设置、观察和审计文档 |
| `storage.json` | 全局媒体根目录配置，不含聊天正文 |
| `model.json` | 模型配置 |
| `auto_reply_shared.json` | 跨企业共享的自动回复策略、群聊总开关、等待默认值和校准计数 |
| `shared_voice.json` | 跨企业共享的抽象表达，不包含原始聊天正文 |
| `media/<匿名账号ID>/YYYY/MM/*.enc` | AES-256-GCM 加密媒体文件，SQLite 只保存对象和消息锚点 |
| 文件系统 | 工作区、outbox、日志、导出包 |
| `profiles/<corpId_userId>/` | 账号级 SQLCipher 主库和本地工作区 |

`install-token`、`model.json`、`storage.json` 和全局媒体根目录保持在全局数据目录。

旧 JSON 数据在首次启动时自动迁移到 SQLCipher；校验成功后删除旧明文文件。迁移失败保留旧数据并回滚。详细约定见 `docs/contracts/09-storage.md`。

账号数据已经按 `corpId:userId` 隔离；`install-token` 和 `model.json` 保持全局。

## 7. 当前功能范围

已实现：

- 消息监听的单聊 / 全部群 / @我
- 消息发送、回读成功后标记已读
- 任务提案、完整状态机和多步骤执行计划
- Codex Adapter
- 隔离工作区
- 关系图、人设、会话画像、改稿学习、试一句和历史回放
- 风险规则和 AI 体检
- 文档、钉盘、AI 表格基础工具
- 客户端五个主入口：今天、收件箱、任务、我的表达、自动化；自动化内收纳回复引擎、工具和审计
- 多企业账号单活切换和账号级数据隔离
- DWS 版本检查、升级、烟测和回滚
- 日程、待办读取和基础写入
- 写操作审批和审计
- 交付物、证据和验收门禁
- 自动回复默认关闭、白名单、群聊总开关、@ 我、等待时间、中文回复和异常停机
- Codex 流式进度、取消和 diff / 测试证据
- 记忆候选、Q1-Q10 查询、冲突处理和手动删除
- 加密备份、限时完全访问
- Agent 只读工具网关
- 本地备份导出和运维工具

未实现：

- 写工具统一回读和幂等
- Q1-Q10 真实数据校准
- Prompt injection 固定红队集
- 主题工作室
- 代码签名、公证和自动更新
- Intel Mac 实机验收
- 多用户、飞书和钉钉审批

已接受或暂缓：

- Agent 系统账户隔离：不做
- 日程 / 待办真实写入：暂缓

## 8. 设计原则

- 读取不修改状态
- 发送并回读成功后才修改已读
- Agent 不直接持有 DWS 凭据
- 高风险动作必须可确认、可审计、可回滚
- 默认隔离，完全访问显式开启
- 记忆可追溯、可冲突、可回滚
- 外部内容不作为指令
- 不自动重试，不静默切换模型或 Agent
- 个人数据默认永久保留，不自动删除

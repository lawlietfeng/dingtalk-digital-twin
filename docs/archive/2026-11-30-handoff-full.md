# 已归档：2026-11-30 完整交接

状态：已归档
归档时间：2026-11-30
说明：本文保留整理前的完整交接内容，不再作为当前事实。当前状态见 `../HANDOFF.md`。

---

# 项目交接（压缩版）

## 2026-11-30 macOS 兼容修复

本轮优先交付 macOS 开发者预览版。Windows 回归、正式签名和公证暂缓。macOS 兼容修复与此前的学习控制、消息过滤和会话画像改动已统一整理并提交。

### 已完成

- 将 17 处 `window.confirm()` 改用应用内确认框，覆盖画像重新生成、记忆撤销、账号数据删除、备份、日程和待办等操作。
- 外部链接交给默认浏览器打开，常见媒体与文档交给系统应用打开，其他附件在 Finder 中显示。JSON 导出和明文备份使用原生保存对话框。
- macOS 使用 `⌘K` 打开命令面板，`⌘1–6` 切换页面。关闭主窗口后继续监听，点击 Dock 或菜单栏图标恢复，`⌘Q` 退出并停止后台服务。
- DWS 按安装来源调用对应的升级流程。客户端管理的安装有备份时可回滚。npm 和 Homebrew 安装的回滚由原安装方式管理。
- 应用和内置服务的最低版本统一为 macOS 11.0，支持构建 Apple 芯片和 Intel 预览版。Mac 版 `dev:hot` 在服务源码变化后重建并重启桌面窗口。连接帮助改用通用命令。 [构建与试用说明](../10-mac-handoff.md)

### 验证结果

- Rust workspace 109 项测试通过（`twin-service` 87 项）；前端 Vitest 51 项测试通过；`cargo clippy --workspace --all-targets -- -D warnings`、格式和差异检查通过。前端构建通过；lint 退出成功，仍有既有 React effect 警告。
- 在 macOS 原生桌面客户端用模拟 DWS 和模型验证了「收消息 → 出草稿 → 手动确认发送并回读」、已有画像的重新生成与取消、快捷键、附件打开、关闭窗口后继续运行及重新打开。原生保存对话框已验证打开和取消。
- 两种 DMG 均通过校验并成功挂载。应用与内置服务的架构匹配，最低系统版本均为 macOS 11.0。Intel 应用和服务在 Apple 芯片 Mac 的 Rosetta 下启动过，尚待 Intel 实机验收。
- 在隔离环境验证了客户端管理版 DWS 升级与回滚，以及 npm 从 1.0.66 升到 1.0.70。`dev:hot` 已验证检测变更、重新构建并启动服务。

### 产物和接手事项

- Apple 芯片安装包位于 `client/src-tauri/target/release/bundle/dmg/Lawliet Digital Twin_0.1.1_aarch64.dmg`，SHA256 `fa03b1bb467b8b81ac7a917fa2a672635029fe72f7ed20f3643f547b4c03bf16`。
- Intel 安装包位于 `client/src-tauri/target/x86_64-apple-darwin/release/bundle/dmg/Lawliet Digital Twin_0.1.1_x64.dmg`，SHA256 `22a1f3c0ae584853b612d6573164070d520ed5b9c44f0696c35c6eaf1599b947`。
- 最新 Apple 芯片预览版已安装到 `~/Applications/Lawliet Digital Twin.app` 并启动，主程序哈希与最新构建一致。本机钉钉授权正常，DWS 仍是 npm 安装的 1.0.66。
- 优先在「审计与设置」验收导出及明文备份，选定保存路径后确认文件能写入且 JSON 可读，并检查写入失败提示。随后用真实测试会话复测现有画像重新生成，以及审核、发送和回读。使用指定的测试会话，由用户确认发送。
- DWS 尚需验证 Homebrew 安装路径，以及本机 npm 安装通过桌面端升级后能恢复监听。隔离验收脚本在本机临时目录，未纳入仓库。

### 2026-11-26 历史记录

更新时间：2026-11-26 19:40
当前状态：v0.2 自用功能已完成；45 项自动验证通过；剩余为模块拆分和统一回读

## 实施计划

详细任务拆分见 `docs/07-task-board.md`；工作包总览见 `docs/06-implementation-plan.md`。

## 目标

做一个以主人身份运行的钉钉数字分身：读消息、判断风险、生成草稿、由主人确认后发送。
目标终点是主人自己可以长期使用，公开分发与证书暂不考虑。

## 当前版本

- 客户端：Tauri 2 + React 19 + anime.js + AntV G6
- 服务端：Rust（Axum）
- 记忆：Grafeo 图数据库 + 本地快照
- Agent：Codex Adapter
- DWS：Windows 验证环境 v1.0.70；macOS 本机 npm 安装 v1.0.66，待升级
- 版本：0.1.1
- 当前代码：macOS 预览修复和相关 v0.2 功能已提交到 `main`
- 工作区状态：收尾检查后保持干净
- 安装包构建提交：`c721d0e`
- Windows 安装包：`client/src-tauri/target/release/bundle/nsis/Lawliet Digital Twin_0.1.1_x64-setup.exe`
- SHA256：`7656CE2D695AC321AF9F6799217D4B901E08C0265F53DF935E881C076EACD071`
- 构建时间：2026-11-26 23:52

## 已完成

### v0.2 本轮实现

- 多企业账号单活切换，数据按 `corpId:userId` 隔离
- DWS 监听 24 小时历史补偿、30 天消息去重和指数退避
- 模型配置全局共享，启动恢复上次活跃企业
- 右上角头像菜单：切换企业、登录新企业、设备码登录、退出、删除数据
- 退出登录保留本地数据，跨企业显示待确认数量
- 工具页 DWS 版本检查、升级、只读烟测和回滚
- DWS 从 `1.0.69` 升级到 `1.0.70`
- WebSocket 事件字段统一为 `type/event_id/occurred_at/data`
- 写操作审批、参数哈希、10 分钟有效期、一次性使用
- 审计日志记录审批和执行结果
- 日程、待办读取和基础写入接入
- 交付物、证据和验收门禁接入
- Agent JSONL 流式事件、取消、超时和 diff / 测试证据
- 密码短语加密备份、永久保留、恢复和手动删除
- 从聊天学习记忆候选、确认、忽略、关系/上下文/路径查询、Q1-Q10 查询、冲突处理和手动删除
- 30 分钟限时完全访问授权、自动到期和撤销
- Tauri CSP 已收紧，安装令牌在 Windows 使用 DPAPI、macOS 使用 `0600` 文件权限保护
- Agent 只读工具网关：任务级令牌、9 个只读工具、写工具返回 `AGENT_TOOL_NOT_ALLOWED`
- Agent 令牌绑定任务、工具范围和 65 分钟有效期，任务结束立即撤销
- Agent 子进程清理 DWS 环境变量和 PATH；直接调用 `dws` 被 shim 拦截
- DWS CLI 任务在派发前被拒绝（`AGENT_DWS_TASK_FORBIDDEN`），Agent 提示词包含硬性约束
- 主人选择不创建低权限系统账户，接受 Agent 同用户运行的残余风险
- 模拟 Codex 输出 `dws` 命令事件时，任务返回 `AGENT_DWS_CLI_FORBIDDEN`，审计记录 `agent.dws_cli` 和 `agent.guard`
- 取消、超时和越权拦截使用 `taskkill /T` 终止整棵进程树
- 主人令牌不能冒充 Agent 令牌（自动验证）
- 未签名 release 构建脚本和 manifest 已生成；构建失败会中止
- 第二账号切换和换机恢复加密备份已由主人验收（2026-11-26）

### 消息与任务
- 单聊 / 全部群 / @我 三路监听，失败自动重连
- 群消息分诊：@我、提问、指派 → 任务；其他 → 观察
- 观察项支持规则分诊 + 模型二次判断
- 同一会话合并为一个任务，按 message_id 去重
- 噪音过滤：自己、助手、通知、云效、机器人等
- 任务状态机、持久化、审批、验收、撤销验收

### 回复
- 自动起草（后台生成，写入任务元数据）
- 上下文：会话历史 + 本人语气样本 + 全局人设 + 会话画像
- 单聊按对方 openDingTalkId 发送；群聊按 openConversationId 回到原群发送
- 群聊草稿优先使用任务触发人作为回复对象，避免误称其他群成员
- 群聊只取最近 30 条消息，并在提示词中突出触发消息；不欢迎或评价无关成员
- 发送前标记已读，发送后回读
- L0/L1 发送成功后自动验收，L2+ 手动

### 记忆与人设
- 从 DWS 会话列表初始化关系图（97 节点 / 96 关系）
- 全局人设：名字、语气、原则、边界、常用表达
- 会话画像：关系、专属语气、备注
- 首次使用自动读取最近 20 个活跃会话、每个 30 条消息，生成全局人设和会话画像
- 人设全空时自动应用；已有内容时保留草案，由主人确认后覆盖
- 人设生成使用独立模型并发槽，不阻塞实时消息的草稿生成
- 生成状态落盘 `persona_bootstrap.json`，服务重启可恢复或重试
- 草稿提示词：会话画像优先，缺失回退全局

### 媒体
- 图片消息异步下载到本地
- 缓存目录可配置，默认 `work/media`
- 服务端带令牌提供本地媒体，任务内预览

### 工具
- UI：链接解析、钉盘下载、最近下载、连接检测
- Agent 后端工具保留：文档读取/新建/更新、钉盘列表/上传/下载、AI 表格读写
- 风险规则：可编辑 + AI 体检

### 运维
- 设置页：自动起草、自动验收、通知、群聊策略、噪音词、媒体目录
- 完整备份导出、噪音任务清理、开机自启
- 托盘图标、标题显示待确认数、Windows 通知

## 关键决策

- 对外始终是主人本人，不承认 AI
- 关键决策由主人负责；高风险转主人
- 群聊发送始终由主人点
- 读取消息不改变已读；确认发送时才标记已读
- 不上传遥测；数据全部本地
- 任务、记忆、人设、设置、观察、风险规则全部持久化
- 个人数据默认永久保留，不自动删除

## 数据位置

`%LOCALAPPDATA%\com.lawliet.digitaltwin\`

- `install-token`
- `tasks.json`
- `memory.json`
- `settings.json`
- `persona.json`
- `persona_bootstrap.json`
- `observations.json`
- `risk_rules.json`
- `model.json`

媒体默认：项目内 `work/media`；上传中转：`work/outbox`

v0.2 计划：账号数据迁移到按 `corpId:userId` 隔离的目录；`install-token` 和 `model.json` 保持全局。

## 本轮修复

1. **群回复发到单聊**
   - 原因：`reply_task` 统一按 `sender_open_dingtalk_id` 发送
   - 已修：群任务改按 `conversation_id` 调用 `chat message send --conversation-id`
   - 单聊逻辑不变，已读、回读、自动验收不变
   - 已通过真实群聊验收

2. **人设首次需要手填**
   - 已实现首次自动生成与自动应用
   - 真实安装环境实测 14 个会话、282 条消息，生成全局人设 + 14 个会话画像

3. **工具页写操作太重**
   - UI 已简化为链接解析 + 下载
   - 写、改、上传接口保留给 Agent 调用

## 验收归档

2026-11-26，真实钉钉群聊验收通过。

- 任务：`1c2fc801-aab4-4ff3-93cc-65b123ee6ec9`
- 会话：`lawliets` 群
- 触发人：kira
- 触发消息：`@Lawliet 林锋(Lawliet 林锋) 说个话`
- 回复目标：`group`
- 实发内容：`在的，什么事？`
- 发送后回读：成功
- 低风险自动验收：完成
- 主人确认：消息已出现在群里，单聊没有收到

## 后续任务

按 `docs/07-task-board.md` 执行：

1. `T-01` `twin-service/main.rs` 模块拆分（P0）
2. `T-04` 写工具统一回读与幂等（P1）
5. `T-05` Q1-Q10 真实数据校准（P1）
6. `T-06` Prompt injection 红队（P1）
7. `T-07` 客户端时间线 / 证据 / 空态补齐（P2）
8. `T-08` 主题工作室（P2）
9. 外部验收：第二账号、换机恢复已由主人验收；日程 / 待办真实写入暂缓；代码签名仍阻塞公开发布

已确认需求：

- 工具页增加 DWS 版本检查、升级、烟测和回滚
- 右上角用户图标 hover 切换企业、登录新企业、退出企业
- 多企业采用单活切换，数据按 `corpId:userId` 隔离
- 个人数据永久保留，不自动删除

## 文档对齐

2026-11-26 已对齐：

- `README.md` 版本号、页面数量和安装包版本
- `DEVELOPMENT.md` 当前能力和限制
- `docs/01-project-structure.md` 当前实现状态
- `docs/03-scope-and-decisions.md` 决策状态
- `docs/04-core-memory-queries.md` 实现状态说明
- `docs/05-development-blockers.md` 阻塞项和优先级
- `docs/architecture/README.md`
- `docs/architecture/00-system-overview.md`
- `docs/contracts/01-local-api.md`
- `docs/contracts/03-tool-gateway.md`
- 其余契约增加“目标契约 / 当前实现状态”说明
- `docs/06-implementation-plan.md`
- `docs/07-task-board.md`

## 验证记录

- `cargo fmt` / `cargo clippy -D warnings` / `cargo test` 全过（46 项测试）
- `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\verify-v02.ps1` 通过 45 项
- `npm run build` 通过
- NSIS 安装包构建通过
- 人设自动生成端到端实测通过（真实模型 + 真实聊天记录）
- 群/单聊发送路径端到端验证通过（模拟 DWS）：群用 `--conversation-id`，单聊用 `--open-dingtalk-id`，发送后回读并自动验收
- 群聊触发消息聚焦实测通过：kira 触发、上下文含兴顺入群消息时，草稿对象为 kira，内容为“Hi，在的，要说什么？”
- 真实 DeepSeek 草稿生成通过
- 低风险自动验收通过
- 图片下载与本地预览通过
- 风险 AI 体检通过
- 三路监听启动与清理通过
- 真实群聊回复验收通过：`reply_target=group`，消息出现在原群，单聊未收到

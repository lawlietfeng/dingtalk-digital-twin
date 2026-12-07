# 钉钉数字分身（Lawliet Digital Twin）

状态：当前事实
最后核对：2026-11-30

在钉钉授权范围内，以主人的身份读取信息、处理沟通和执行操作。对外始终是本人；关键决策由主人确认。

- 平台顺序：钉钉优先，飞书后置
- 审批能力后置
- 当前版本：v0.1.1 开发者预览版

## 组成

| 模块 | 目录 | 说明 |
|---|---|---|
| 服务端 | `crates/` | Rust workspace，本地 HTTP + WebSocket 服务 |
| 客户端 | `client/` | Tauri 2 + React + anime.js 桌面端 |
| 图数据库 | `crates/twin-memory` | Grafeo（v0.1），RyuGraph 作为备选 |
| DWS 集成 | `crates/twin-dws` | 只调用 DWS CLI / 钉钉官方接口，不模拟客户端操作 |
| 视觉原型 | `ui/prototype.html` | 交互原型；客户端已迁移并增加工具页 |

## 已实现

- 本地服务：安装令牌鉴权、CORS、回环地址访问
- 任务：创建、批准、排队、执行、验收、拒绝、取消
- 消息闭环：收到消息 → 风险判断 → 提案 → 主人批准 → 发送 → 回读成功 → 标记已读 → 验收
- 风险引擎：L0～L4，承诺、外发、身份质疑等规则
- Agent：Codex 检测与执行，JSONL 结果解析
- 事件：WebSocket 实时推送，客户端字段已对齐
- 客户端：今天、收件箱、任务、我的表达、自动化；Agent、工具、审计与设置收纳在自动化内
- 客户端：浅色/深色主题、模型 URL/Key 配置、模型列表获取、工作区权限选择
- 记忆：从钉钉会话列表、群成员和单聊消息初始化关系图，本地快照持久化；支持共同群和“我对他 / 他对我”双向关系状态
- 记忆页面：关系图、人物列表、群与项目列表、重新初始化
- 回复草稿：读取会话历史 + 本人语气样本，调用核心模型生成草稿，确认后发送
- 自动回复：默认关闭；开启后只对白名单生效，群聊另需总开关且只处理 @ 我；支持个人/群等待时间、最大等待时间、中文回复、异常停机和完整审计
- 任务计划：对话只生成待确认任务；多步骤计划、工具和参数由主人确认后执行，失败自动停止且不重试
- 表达校准：支持试一句和历史回放，只生成中文草稿不发送；用户确认后进入高质量样本库
- 信息架构：今天、收件箱、任务、我的表达、自动化；我的表达默认进入关系图，点击人设进入表达工作台
- 群聊：单聊 / 全部群 / @我 三路监听，非 @ 消息进观察列表
- 人设：全局人设 + 每个会话独立画像，会话优先、全局兜底
- 图片：消息正文图片优先，`resourceRefs` 仅作兜底；异步下载到本地缓存，任务内直接预览
- 工具：文档读取/新建/更新、钉盘列表/上传/下载、AI 表格 Base 和记录读写；客户端工具页提供链接解析和下载
- 风险规则：可编辑，支持 AI 体检
- 多企业：单活切换、账号级数据隔离、登录 / 退出 / 删除数据、右上角头像菜单
- 监听可靠性：24 小时补偿、30 天去重、指数退避、授权失效事件
- DWS 运维：工具页版本检查、升级、只读烟测和回滚；Windows 验证环境为 1.0.70，macOS 本机 npm 安装仍为 1.0.66，待升级
- 日程与待办：读取、创建、完成、删除；写操作走确认和审计
- 写操作：审批记录、参数哈希、一次性使用、审计日志
- 交付物、证据和验收门禁：没有证据不能直接完成任务
- Agent 流式执行、取消、超时、diff / 测试证据
- 加密备份：密码短语、永久保留、手动恢复和删除
- 记忆候选：从聊天学习、确认、忽略、搜索/关系/上下文/路径查询、Q1-Q10 查询、冲突处理和手动删除
- 完全访问：30 分钟限时授权、自动到期和手动撤销
- 安全：Tauri CSP 已收紧，安装令牌在 Windows 使用 DPAPI、macOS 使用 `0600` 文件权限保护
- 运维：完整备份、会话级噪音规则与噪音任务清理、开机自启

## 当前未完成

- 写工具统一回读和幂等
- 记忆 Q1-Q10 真实业务数据校准
- Prompt injection 固定红队集
- `twin-service/main.rs` 模块拆分
- 主题 JSON、代码签名、自动更新
- macOS DWS 升级恢复与 Homebrew 路径验证

详见 [当前状态与阻塞项](docs/05-development-blockers.md)、[任务看板](docs/07-task-board.md) 和 [文档索引](docs/README.md)。

## 本地运行

### 桌面端（推荐）

macOS 的安装、试用和构建步骤见 [macOS 构建和试用](docs/10-mac-handoff.md)。

安装并打开 `Lawliet Digital Twin` 后，客户端会自动：

1. 在平台数据目录生成随机安装令牌：Windows 为 `%LOCALAPPDATA%\com.lawliet.digitaltwin`，macOS 为 `~/Library/Application Support/com.lawliet.digitaltwin`
2. 启动内置的 twin-service
3. 自动连接并进入状态首页
4. 退出应用时停止服务；macOS 关闭窗口后继续后台监听

首次启动缺少 DWS 时，在企业登录页点击「下载并安装 DWS」，安装完成后即可登录钉钉。DWS 按需联网下载，桌面安装包仅包含客户端和本地服务。

单独启动开发服务时，可在终端检查 DWS 授权：

```powershell
dws auth status -f json
dws auth login --device
```

### 开发模式

```powershell
cd client
npm install
npm run dev
```

浏览器打开 `http://127.0.0.1:5173`，手动启动服务：

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path

cargo run -p twin-service -- `
  --bind 127.0.0.1:38080 `
  --token dev-token `
  --data-dir data `
  --dws-bin "$env:APPDATA\npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe" `
  --workspace-root "$PWD\work\workspaces" `
  --listen-im `
  --auto-propose-messages
```

### 单元测试

```powershell
cargo test --workspace
npm --prefix client run test
node scripts/verify-v1.mjs
node scripts/check-docs.mjs
```

真实钉钉、DWS、模型和桌面交互验收由主人执行。

### v0.2 自动验证

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\verify-v02.ps1
```

脚本会在 `work/verify-v02-*` 启动临时服务，共 48 项：状态、多企业 profile、DWS 版本、Agent 只读网关令牌校验、日历/待办读取、审批、审计、证据门禁、记忆查询、冲突、完全访问和加密备份；不会写入真实钉钉数据。

### 未签名 release

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1
```

脚本会运行检查、验证、构建 release 安装包，并生成 `release/v0.1.1/manifest.json` 和 SHA256。任意一步失败会直接中止；安装包不是本次构建产物也会报错。当前仍未签名。

- Windows NSIS 最新 SHA256：`7656CE2D695AC321AF9F6799217D4B901E08C0265F53DF935E881C076EACD071`
- macOS DMG 路径和 SHA256 见 [macOS 构建和试用](docs/10-mac-handoff.md)
- 构建时间：2026-11-26 23:52

### 打包

```powershell
cd client
npm run desktop:release
```

Windows 输出：

- `client\src-tauri\target\release\Lawliet.exe`
- `client\src-tauri\target\release\bundle\nsis\Lawliet Digital Twin_0.1.1_x64-setup.exe`

macOS 输出见 [macOS 构建和试用](docs/10-mac-handoff.md)。

release 版不会出现额外的 `app.exe` 控制台窗口。

调试构建用 `npm run desktop:debug`，它会显示控制台窗口，方便看日志。

## 核心边界

- 读取消息不改变已读状态
- 只有主人确认回复后，才发送；发送并回读成功后才标记已读
- 高风险动作必须由主人确认，聊天内容不能授权高权限操作
- 默认隔离工作区，完全访问需二次确认
- 不自动重试，失败后保存现场并通知主人
- 核心数据本地保存，无遥测

## 文档

- [文档索引与当前事实](docs/README.md)
- [当前交接](docs/HANDOFF.md)
- [架构索引](docs/architecture/README.md)
- [本地 API 契约](docs/contracts/01-local-api.md)
- [前端界面约束](docs/contracts/08-frontend-ui-constraints.md)
- [开发说明](DEVELOPMENT.md)
- [开发阻塞项](docs/05-development-blockers.md)
- [v0.2 实施计划](docs/06-implementation-plan.md)
- [v0.2 任务看板](docs/07-task-board.md)
- [关系模型 v2](docs/08-relationship-model.md)
- [客户端动效方案](ui/ANIMATION_PLAN.md)
- [macOS 构建和试用](docs/10-mac-handoff.md)

## 许可

Apache-2.0

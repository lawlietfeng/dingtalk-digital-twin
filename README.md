# 钉钉数字分身（Lawliet Digital Twin）

在钉钉授权范围内，以主人的身份读取信息、处理沟通和执行操作。对外始终是本人；关键决策由主人确认。

- 平台顺序：钉钉优先，飞书后置
- 审批能力后置
- 当前版本：v0.1 开发者预览版

## 组成

| 模块 | 目录 | 说明 |
|---|---|---|
| 服务端 | `crates/` | Rust workspace，本地 HTTP + WebSocket 服务 |
| 客户端 | `client/` | Tauri 2 + React + anime.js 桌面端 |
| 图数据库 | `crates/twin-memory` | Grafeo（v0.1），RyuGraph 作为备选 |
| DWS 集成 | `crates/twin-dws` | 只调用 DWS CLI / 钉钉官方接口，不模拟客户端操作 |
| 视觉原型 | `ui/prototype.html` | 五页面交互原型，客户端已迁移 |

## 已实现

- 本地服务：安装令牌鉴权、CORS、回环地址访问
- 任务：创建、批准、排队、执行、验收、拒绝、取消
- 消息闭环：收到消息 → 风险判断 → 提案 → 主人批准 → 标记已读 → 发送 → 回读 → 验收
- 风险引擎：L0～L4，承诺、外发、身份质疑等规则
- Agent：Codex 检测与执行，JSONL 结果解析
- 事件：WebSocket 实时推送
- 客户端：状态首页、任务与确认、记忆与关系、Agent 与权限、审计与设置
- 客户端：浅色/深色主题、模型 URL/Key 配置、模型列表获取、工作区权限选择
- 记忆：从钉钉会话列表初始化关系图，本地快照持久化，重启后自动回灌
- 记忆页面：关系图、人物列表、群与项目列表、重新初始化
- 回复草稿：读取会话历史 + 本人语气样本，调用核心模型生成草稿，确认后发送
- 群聊：单聊 / 全部群 / @我 三路监听，非 @ 消息进观察列表
- 人设：全局人设 + 每个会话独立画像，会话优先、全局兜底
- 图片：异步下载到本地缓存，任务内直接预览
- 工具：文档读取、钉盘列表、AI 表格 Base
- 风险规则：可编辑，支持 AI 体检
- 运维：完整备份、噪音任务清理、开机自启

## 本地运行

### 桌面端（推荐）

安装并打开 `Lawliet Digital Twin` 后，客户端会自动：

1. 在 `%LOCALAPPDATA%\com.lawliet.digitaltwin` 生成随机安装令牌
2. 启动内置的 twin-service
3. 自动连接并进入状态首页
4. 关闭客户端时停止服务

无需手动开终端。开发阶段仍然需要本机已安装并授权 DWS：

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
  --dws-bin "C:\Users\Administrator\AppData\Roaming\npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe" `
  --workspace-root "D:\lawliet\dingtalk-digital-twin\work\workspaces" `
  --listen-im `
  --auto-propose-messages
```

### 打包

```powershell
cd client
npm run desktop:release
```

输出：

- `client\src-tauri\target\release\Lawliet.exe`
- `client\src-tauri\target\release\bundle\nsis\Lawliet Digital Twin_0.1.0_x64-setup.exe`

release 版不会出现额外的 `app.exe` 控制台窗口。

调试构建用 `npm run desktop:debug`，它会显示控制台窗口，方便看日志。

## 核心边界

- 读取消息不改变已读状态
- 只有主人确认回复后，才标记已读、发送、回读
- 高风险动作必须由主人确认，聊天内容不能授权高权限操作
- 默认隔离工作区，完全访问需二次确认
- 不自动重试，失败后保存现场并通知主人
- 核心数据本地保存，无遥测

## 文档

- [架构索引](docs/architecture/README.md)
- [本地 API 契约](docs/contracts/01-local-api.md)
- [开发说明](DEVELOPMENT.md)
- [开发阻塞项](docs/05-development-blockers.md)
- [客户端动效方案](ui/ANIMATION_PLAN.md)

## 许可

Apache-2.0

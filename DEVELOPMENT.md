# 开发说明

状态：当前事实
最后核对：2026-12-01

## 当前状态

当前版本：`v0.1.1` 开发者预览版，自用主链路已验收。当前状态源见 `docs/05-development-blockers.md`，任务拆分见 `docs/07-task-board.md`，文档入口见 `docs/README.md`。

已完成：

- Rust workspace、本地 HTTP + WebSocket 服务
- 安装令牌鉴权、CORS、回环地址访问
- 任务状态机、SQLCipher 持久化、审批 / 验收 / 取消
- 消息闭环：收到消息 → 风险判断 → 提案 → 主人批准 → 标记已读 → 发送 → 回读 → 验收
- 风险引擎和风险规则编辑、AI 体检
- Codex 检测、任务执行和 JSONL 结果解析
- WebSocket 事件推送和客户端断线重连
- DWS 单聊 / 全部群 / @我 三路监听
- DWS 群聊发送、发送后回读、低风险自动验收
- 模型 URL / Key / 模型列表 / 上下文窗口 / 思考等级配置
- 人设、会话画像、人设自动生成
- 会话关系图初始化、群成员共同群关系和双向关系状态
- 关系图三种视角和“我对他 / 他对我”关系卡
- 图片等媒体异步下载和本地预览；消息正文图片优先，`resourceRefs` 仅兜底
- 文档读取 / 新建 / 更新
- 钉盘列表 / 上传 / 下载
- AI 表格 Base 列表和记录增 / 改 / 删
- 当前账号加密分卷导出/增量导入、噪音任务清理、开机自启、托盘提醒
- 多企业账号单活切换、账号级数据隔离、登录/退出/删除数据
- DWS 监听 24 小时补偿、30 天去重、指数退避和授权失效事件
- 工具页 DWS 版本检查、升级、只读烟测和回滚
- 日历、待办读取和基础写入
- 写操作审批与审计后端
- 交付物、证据和任务验收门禁
- Agent 流式 JSONL 事件、取消、超时和 diff / 测试证据
- SQLCipher 账号主库、AES-256-GCM 媒体、FTS5 当前账号搜索、媒体目录迁移和清理；主人已验收（2026-12-01）
- 从聊天学习记忆候选、确认、忽略、关系/上下文/路径查询、Q1-Q10 查询、冲突处理和手动删除
- 30 分钟限时完全访问授权和撤销
- Tauri CSP 已收紧，安装令牌在 Windows 使用 DPAPI、macOS 使用 `0600` 文件权限保护
- Agent 只读工具网关：任务级令牌、9 个只读工具、写工具拒绝
- Tauri 桌面端 sidecar 启动、Windows NSIS 安装包和 macOS DMG

当前限制与已接受风险：

- DWS 授权失败时没有完整的恢复引导
- 系统账户隔离按主人决定不做，接受 Agent 同用户运行的残余风险
- 写工具统一回读和幂等仍待补
- 日程、待办真实写入暂缓（主人决定，不作为当前阻塞）
- `twin-service/main.rs` 约 1.2 万行，模块拆分待做
- 主题 JSON、代码签名、自动更新尚未实现
- macOS DWS 升级恢复和 Homebrew 路径尚未实机验证
- 前端 lint 仍有既有 React effect 警告

## 环境

- Rust stable；Windows 使用 MSVC，macOS 使用 Xcode 或 Command Line Tools
- Windows：Visual Studio Build Tools
- Node.js
- DWS CLI：Windows 验证环境 `v1.0.70`；macOS 本机 npm 安装 `v1.0.66`，待升级
- Codex CLI `0.171.0-alpha.13.2`

检查：

```powershell
rustc --version
cargo --version
node --version
dws --version
codex --version
```

如果 `cargo` 不在 PATH 中：

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path
```

## 开发热更新（推荐）

开发阶段不需要重新安装。启动一次固定开发窗口：

```powershell
cd client
npm run dev:hot
```

macOS 如未同意 Xcode 许可协议，使用当前可用的命令行工具启动：

```sh
DEVELOPER_DIR=/Library/Developer/CommandLineTools npm --prefix client run dev:hot
```

- 前端：Vite HMR，保存即更新。
- Tauri 壳层：修改 `client/src-tauri` 后由 Tauri 自动重启。
- 后端：修改 `crates/` 后脚本自动重建 `twin-service` 并重启开发窗口。
- 数据：使用真实本地数据目录；启动前会关闭占用 `38080` 的旧客户端。
- 验收：热更新完成后确认只有一个开发实例，并将开发窗口置于前台供主人直接检查。
- 发布：只在需要交付时执行 `npm run desktop:release`，日常开发不构建安装包。

## 运行服务（Windows 示例）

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

桌面端会自动生成随机安装令牌并启动 sidecar，不需要手动执行上面的命令。

## 接口检查

```powershell
Invoke-RestMethod http://127.0.0.1:38080/health
Invoke-RestMethod -Uri http://127.0.0.1:38080/api/v1/status -Headers @{ Authorization = "Bearer dev-token" }
Invoke-RestMethod -Uri http://127.0.0.1:38080/api/v1/agents -Headers @{ Authorization = "Bearer dev-token" }
Invoke-RestMethod -Uri http://127.0.0.1:38080/api/v1/dws/status -Headers @{ Authorization = "Bearer dev-token" }
```

当前 API 的实际路由以 `crates/twin-service/src/main.rs` 的 `app()` 为准，目标契约见 `docs/contracts/01-local-api.md`。

## 测试

```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
node scripts/check-docs.mjs
```

客户端：

```powershell
cd client
npm run test
npm run build
npm run lint
```

`npm run test:coverage` 可生成前端覆盖率报告。当前基线为 Rust 135 项、前端 59 项。

v0.2 自动验证：

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\verify-v02.ps1
```

脚本会启动临时服务并验证 48 个断言：多企业 profile、DWS 版本、Agent 网关令牌校验、日历/待办读取、审批、审计、证据门禁、记忆查询、冲突、完全访问和加密备份。

未签名 release：

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1
```

会运行检查、v0.2 自动验证、构建 release 安装包，并生成 `release/v0.1.1/manifest.json`。任一步失败会中止，安装包不是本次构建产物也会报错。

Windows NSIS SHA256：`7656CE2D695AC321AF9F6799217D4B901E08C0265F53DF935E881C076EACD071`。macOS DMG 的路径和 SHA 见 `docs/10-mac-handoff.md`。

桌面安装包：

安装包可在本地目标平台或 GitHub Actions 原生平台 Runner 构建，不使用 macOS 交叉编译 Windows 安装包。

```powershell
cd client
npm run desktop:release
```

Windows 输出：

- `client\src-tauri\target\release\Lawliet.exe`
- `client\src-tauri\target\release\bundle\nsis\Lawliet Digital Twin_0.1.1_x64-setup.exe`

macOS 输出见 `docs/10-mac-handoff.md`。

## 数据位置

桌面端数据默认位于：

```text
Windows: %LOCALAPPDATA%\com.lawliet.digitaltwin\
macOS:   ~/Library/Application Support/com.lawliet.digitaltwin/
```

v0.2 实际目录：

```text
install-token
model.json
storage.json
media/
  <匿名账号ID>/
    YYYY/
      MM/
        <内容哈希>.enc
profiles/
  <corpId>_<userId>/
    data.sqlite
    data.sqlite-wal
    data.sqlite-shm
    .storage-key        # 系统钥匙串不可用时的兜底密钥文件
    work/workspaces/
```

`install-token`、`model.json`、`storage.json` 和全局媒体根目录共享，其余账号数据按 profile 隔离。

升级时自动把旧 JSON、聊天缓存、审计和明文媒体迁移到 SQLCipher/加密媒体库；校验成功后删除旧明文。迁移失败保留旧数据。

当前安装令牌是本地文件：Windows 使用 DPAPI，macOS 使用 `0600` 权限；仍不是系统密钥库。

## 注意事项

- 不要把 DWS 凭据、API Key 或完整聊天正文写入日志
- 修改写工具时必须同时考虑风险判断、主人确认、回读和审计
- 修改监听逻辑时必须考虑断线、重启、重复事件和授权过期
- 修改存储结构时必须考虑旧数据兼容和备份恢复
- 发布正式版本前必须补代码签名和第三方许可检查

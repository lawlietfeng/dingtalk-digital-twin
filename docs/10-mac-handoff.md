# macOS 开发交接

更新时间：2026-11-28  
交接基线：`ab05742`  
仓库：`https://codeup.aliyun.com/6423da64e477e2050c64b42b/dingtalk-digital-twin.git`

## 结论

可以移到 Mac 上做日常开发，但分两个阶段：

1. **先跑浏览器开发模式**：Rust 服务 + React 前端。当前可以直接做。
2. **再补 macOS 桌面端适配**：Tauri sidecar、DWS 路径、进程管理和打包配置。当前还不能直接在 Mac 上稳定构建桌面安装包。

建议分工：

- Mac：写代码、跑测试、调前端、调试服务端
- Windows 机器或 Windows CI：构建和验收 `.exe` / NSIS 安装包
- 不要在 Mac 上强行交叉编译 Windows 安装包

## 1. 环境准备

当前 Windows 验证环境：

- Rust stable，测试时 `rustc 1.100.0`
- Node.js v24.22.3
- npm 11.19.1
- DWS CLI v1.0.70
- Codex CLI 0.171.0-alpha.13

Mac 首次准备：

```bash
xcode-select --install

# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
rustup toolchain install stable
rustup component add rustfmt clippy

# Node 24，建议用 nvm 或官方安装包，不要混用多个 Node 版本
node --version
npm --version

# DWS
npm install -g dingtalk-workspace-cli@1.0.70
command -v dws
dws --version

# Codex CLI，按当前团队版本安装
codex --version
```

DWS 授权：

```bash
dws auth status -f json
dws auth login --device --no-browser
```

注意：Windows 和 Mac 的 DWS 登录态相互独立，需要分别授权。

## 2. 拉取代码

```bash
git clone https://codeup.aliyun.com/6423da64e477e2050c64b42b/dingtalk-digital-twin.git
cd dingtalk-digital-twin
npm --prefix client install
```

如果本机使用 Apple Silicon，Rust 默认目标通常是 `aarch64-apple-darwin`；Intel Mac 是 `x86_64-apple-darwin`。可用下面的命令确认：

```bash
uname -m
rustc -vV | grep host
```

## 3. 启动浏览器开发模式

当前最稳的方式是两个终端。

终端 A，启动本地服务：

```bash
export DWS_BIN="$(command -v dws)"

cargo run -p twin-service -- \
  --bind 127.0.0.1:38080 \
  --token dev-token \
  --data-dir "$PWD/data" \
  --workspace-root "$PWD/work/workspaces" \
  --listen-im \
  --auto-propose-messages
```

终端 B，启动前端：

```bash
cd client
npm run dev
```

浏览器打开：

```text
http://127.0.0.1:5173
```

检查服务：

```bash
curl -s http://127.0.0.1:38080/health
curl -s -H "Authorization: Bearer dev-token" http://127.0.0.1:38080/api/v1/status
```

开发模式下数据目录是项目里的 `data/`，不是桌面客户端的用户数据目录。不要把 `data/`、`work/`、`model.json` 或 `install-token` 提交到 Git。

## 4. 当前 Mac 上不要直接运行的命令

下面这些命令目前仍绑定 Windows：

```text
npm run dev:hot
npm run sidecar:debug
npm run sidecar:release
npm run desktop:dev
npm run desktop:debug
npm run desktop:release
pwsh -File scripts/verify-v02.ps1
pwsh -File scripts/release.ps1
```

原因包括：

- 脚本调用 PowerShell 和 Windows 路径
- sidecar 名称写死为 `twin-service-x86_64-pc-windows-msvc.exe`
- 进程清理使用 `taskkill`
- Tauri 打包目标只有 NSIS
- DWS 默认路径写死为 `dws.exe`
- Windows 安装包不能在 macOS 上正常生成

Mac 上先使用第 3 节的浏览器开发模式，不要先花时间修打包。

## 5. 数据迁移

Windows 桌面端数据目录：

```text
%LOCALAPPDATA%\com.lawliet.digitaltwin\
```

Mac 桌面端预期数据目录：

```text
~/Library/Application Support/com.lawliet.digitaltwin/
```

推荐迁移方式：

1. 在 Windows 客户端导出加密备份。
2. 在 Mac 上完成 DWS 授权。
3. 打开 Mac 客户端后恢复备份。
4. 重新填写模型 Base URL、API Key 和模型名。
5. 重新确认 Agent、托盘、通知、开机自启等本机能力。

不要直接复制整个 Windows 数据目录。特别注意：

- `install-token` 在 Windows 上可能使用 DPAPI 保护，Mac 无法解密。
- `model.json` 包含本机模型配置，API Key 不要随仓库或聊天工具传递。
- DWS 授权、安装令牌和本机路径都不应跨机器复用。

## 6. 当前 macOS 适配清单

| 位置 | 当前问题 | 处理方向 |
|---|---|---|
| `rust-toolchain.toml` | 固定安装 Windows target | 删除固定 target，或按平台配置 |
| `client/package.json` | sidecar、热更新脚本调用 PowerShell | 增加 macOS 对应 `npm` 脚本 |
| `scripts/prepare-sidecar.ps1` | 只生成 Windows `.exe` | 新增 `prepare-sidecar.sh`，输出对应 Darwin target |
| `scripts/dev-hot.ps1` | `taskkill`、PowerShell、`.exe` | 新增 macOS 开发脚本，使用进程组和 `kill` |
| `scripts/verify-v02.ps1` | `LOCALAPPDATA`、`.exe`、Windows 路径 | 新增 `.sh` 版本，或迁移为 Rust/Node 跨平台验证 |
| `scripts/release.ps1` | 只构建 NSIS | 拆分 Windows 和 macOS release 流程 |
| `client/src-tauri/tauri.conf.json` | `targets: ["nsis"]` | 增加 `tauri.macos.conf.json`，使用 `app` / `dmg` |
| `find_dws_binary()` | 只查 `APPDATA` 和 `dws.exe` | 优先 `DWS_BIN`，macOS 查 `which dws` |
| `find_npm()` | 使用 `npm.cmd` | macOS 使用 `npm` |
| `find_service_binary()` | 查找 `twin-service.exe` | 按 target triple 查找 `twin-service-aarch64-apple-darwin` 等 |
| `crates/twin-service/src/main.rs` | `dws_bin` 默认 `dws.exe` | 改为跨平台默认值，或要求显式传入 |
| `twin-agent` | DWS guard 使用 `cmd`、`dws.cmd`、`taskkill` | 增加 macOS shell shim 和进程组清理 |
| `install-token` | 仅 Windows 有 DPAPI | macOS 使用 Keychain，或明确保留文件回退并记录安全债务 |

建议先完成这些适配，再宣称“Mac 可以构建桌面客户端”。

## 7. 推荐的 Mac 桌面适配顺序

### 第一步：开发模式可重复

- `DWS_BIN`、`CODEX_BIN` 可配置
- 服务端能用 `dws`（无 `.exe`）启动
- 浏览器开发流程稳定
- `cargo test --workspace`、`npm run build` 可重复通过

### 第二步：sidecar 可构建

```bash
rustup target list --installed
cargo build -p twin-service --release
```

为 Tauri 生成对应文件：

```text
client/src-tauri/binaries/twin-service-aarch64-apple-darwin
client/src-tauri/binaries/twin-service-x86_64-apple-darwin
```

实际只生成当前 Mac 架构需要的那个即可。sidecar 需要可执行权限。

### 第三步：Tauri 桌面壳

- 使用独立的 `tauri.macos.conf.json`
- bundle 目标改为 `app` / `dmg`
- 修正托盘、通知、开机自启的 macOS 行为
- 验证 DWS 登录、服务启动、服务退出和残留进程

### 第四步：本机安全能力

- 安装令牌迁移到 macOS Keychain
- 明确模型 API Key 的存储位置和保护方式
- 确认 Agent DWS 拦截在 macOS 上同样有效
- 验证应用退出后没有孤儿 `twin-service` / `dws` 进程

## 8. 代码检查和验证

Mac 上先使用这些跨平台检查：

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

cd client
npm run build
npm run lint
npm run verify:graph
```

当前 Windows 基线验证结果：

- `cargo test -p twin-service`：47 项通过
- `npm run build`：通过
- 主要功能：任务队列、关系模型、消息监听、草稿、备份、Agent 网关

`verify-v02.ps1` 是 Windows 专用验证入口，不要在 Mac 上把它当作跨平台验证结果。

## 9. 日常维护约定

- 从 Codeup 拉取最新代码，开发前先确认工作区干净。
- 大改动前先读 `docs/05-development-blockers.md` 和 `docs/07-task-board.md`。
- 修改前端界面时遵守 `docs/contracts/08-frontend-ui-constraints.md`。
- 修改消息发送、写工具、监听、审批时，要同时考虑风险判断、确认、回读和审计。
- 修改本地数据结构时，保留旧 JSON 兼容和备份恢复路径。
- 不把真实聊天、DWS 凭据、API Key、用户数据目录和本地媒体提交到 Git。
- Windows 安装包继续在 Windows 上构建和验收；Mac 负责开发质量和代码测试。

## 10. 交接后的第一轮检查

Mac 上按顺序确认：

1. `dws --version` 和 `dws auth status -f json` 正常。
2. `cargo test --workspace` 通过。
3. `npm --prefix client run build` 通过。
4. 浏览器开发模式能打开首页。
5. 能读取任务队列和对话详情。
6. 能读取记忆 / 关系数据。
7. 能使用 DWS 读取一个测试会话，但不发送真实消息。
8. 需要真实发送时，先在测试账号或测试群验证。

完成这些后，再进入 Tauri macOS 桌面适配。

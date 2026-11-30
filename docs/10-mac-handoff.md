# macOS 构建和试用

状态：当前事实
最后核对：2026-11-30
适用版本：`v0.1.1` 开发者预览版

## 安装试用

1. 打开当前 Mac 架构对应的 `.dmg`，将 Lawliet Digital Twin 拖到「应用程序」。
2. 本机缺少 DWS 时，在客户端点击「下载并安装 DWS」。随后选择「浏览器登录」或「重新登录」，完成钉钉授权。
3. 在「智能体」配置模型 Base URL、API Key 和模型名。
4. 让另一个账号发一条钉钉私聊。在「任务」查看草稿，按需修改，再点「发送并回读」。

Mac 与 Windows 各自保留本地数据和登录状态。Mac 数据位于 `~/Library/Application Support/com.lawliet.digitaltwin/`。从「工具 → 运行环境」可以更新客户端、npm 或 Homebrew 安装的 DWS。客户端安装的 DWS 有备份时可回滚。其他安装方式请用原工具完成更新。

本机当前 DWS 为 npm 安装的 `1.0.66`，检测到 `1.0.70` 可升级。升级后恢复监听和 Homebrew 路径仍需实机验证。

关闭主窗口后，分身继续在后台监听。点击 Dock 图标或菜单栏图标恢复窗口，按 `⌘Q` 退出应用并停止监听。用 `⌘1` 至 `⌘6` 切换页面，`⌘K` 打开命令面板。

## 本地开发与打包

需要 Rust、Node.js、npm 和已配置的 Xcode 或 Command Line Tools。

```sh
npm --prefix client ci
npm --prefix client run desktop:dev
npm --prefix client run dev:hot
npm --prefix client run desktop:release
```

`desktop:dev` 启动桌面开发窗口，前端保存后即时更新。`dev:hot` 还会在服务端源码保存后重建并重启窗口。启动前用 `⌘Q` 退出占用 38080 端口的桌面客户端。

预览版应用和服务均以 macOS 11.0 为最低版本。默认构建主机架构，产物位于 `client/src-tauri/target/release/bundle/`。在任一 Mac 上可显式构建 Intel 版。

```sh
rustup target add x86_64-apple-darwin
npm --prefix client run desktop:release -- --target x86_64-apple-darwin
```

Intel 版产物位于 `client/src-tauri/target/x86_64-apple-darwin/release/bundle/`。需要交叉构建 Apple 芯片版时，将上面的目标改为 `aarch64-apple-darwin`。两种安装包都按开发者预览版交付。

若系统选择了尚未配置的 Xcode，且已经安装 Command Line Tools，可以只为当前构建指定工具链。

```sh
DEVELOPER_DIR=/Library/Developer/CommandLineTools npm --prefix client run desktop:release
```

DWS 优先读取 `DWS_BIN`，也支持从 PATH、常见安装目录及默认 nvm 目录查找。用自定义路径时，建议填 DWS 原生二进制的绝对路径。

## 浏览器开发模式

从仓库根目录启动本地服务。

```sh
cargo run -p twin-service -- \
  --bind 127.0.0.1:38080 \
  --token dev-token \
  --data-dir "$PWD/data" \
  --workspace-root "$PWD/work/workspaces" \
  --listen-im \
  --auto-propose-messages
```

在另一个终端运行 `npm --prefix client run dev`，打开 `http://127.0.0.1:5173`。这个模式使用仓库内的 `data/`。

## 本地检查

```sh
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo fmt --all -- --check
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo clippy --locked --workspace --all-targets -- -D warnings
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo test --locked --workspace
npm --prefix client run test
npm --prefix client run build
npm --prefix client run lint
node scripts/check-docs.mjs
```

`scripts/` 下的 PowerShell 发布与验证入口用于 Windows。macOS 使用上面的 `desktop:release`，文档检查使用 `node scripts/check-docs.mjs`。

## 当前安装包

- Apple 芯片：`client/src-tauri/target/release/bundle/dmg/Lawliet Digital Twin_0.1.1_aarch64.dmg`
- Intel：`client/src-tauri/target/x86_64-apple-darwin/release/bundle/dmg/Lawliet Digital Twin_0.1.1_x64.dmg`
- Apple 芯片 SHA256：`fa03b1bb467b8b81ac7a917fa2a672635029fe72f7ed20f3643f547b4c03bf16`
- Intel SHA256：`22a1f3c0ae584853b612d6573164070d520ed5b9c44f0696c35c6eaf1599b947`

两种 DMG 均未签名；Intel 构建尚未在 Intel 实机验收。

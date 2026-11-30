# 当前交接

状态：当前事实
最后核对：2026-11-30
适用版本：`v0.1.1` 开发者预览版

## 1. 当前结论

macOS 开发者预览版已完成并可运行，Windows 保持已有开发者预览能力。当前代码、测试和 macOS 安装包已完成收尾；公开发布仍阻塞于代码签名和自动更新通道。

## 2. 当前环境

- 分支：`main`
- Rust：110 项测试通过，其中 `twin-service` 88 项
- 前端：Vitest 51 项通过，语句覆盖率 75.43%
- Windows 自动验证脚本：48 个断言
- Codex：`0.171.0-alpha.13.2`
- Windows DWS：`v1.0.70`
- macOS DWS：本机 npm 安装 `v1.0.66`，检测到 `1.0.70` 可升级
- macOS 最低版本：11.0
- 已安装 Apple 芯片预览版：`~/Applications/Lawliet Digital Twin.app`

## 3. 已完成

- macOS 原生窗口、快捷键、文件打开和保存对话框
- macOS sidecar、DWS 查找、升级和回滚适配
- Windows NSIS 与 macOS arm64 / x86_64 DMG
- 17 处原生确认框替换为应用内确认框
- 学习控制、消息过滤、关系画像和人设生成
- 多企业账号、监听补偿、写操作审批和审计
- Agent 流式执行、取消、任务级令牌和 DWS 命令拦截
- 记忆候选、查询、冲突处理和加密备份
- 对话记录图片去重：正文图片优先，`resourceRefs` 仅兜底；主人已验收
- 前端和后端单元测试基线

## 4. 当前产物

Apple 芯片 DMG：

```text
client/src-tauri/target/release/bundle/dmg/Lawliet Digital Twin_0.1.1_aarch64.dmg
SHA256 fa03b1bb467b8b81ac7a917fa2a672635029fe72f7ed20f3643f547b4c03bf16
```

Intel DMG：

```text
client/src-tauri/target/x86_64-apple-darwin/release/bundle/dmg/Lawliet Digital Twin_0.1.1_x64.dmg
SHA256 22a1f3c0ae584853b612d6573164070d520ed5b9c44f0696c35c6eaf1599b947
```

Windows NSIS 和其历史 SHA 见 `docs/07-task-board.md`。

## 5. 剩余内部工作

- T-01：拆分 `twin-service/main.rs`
- T-04：写工具统一回读和幂等
- T-05：Q1-Q10 真实数据校准
- T-06：Prompt injection 红队
- T-07：客户端体验补齐
- T-08：主题工作室

## 6. 主人验收项

优先验收：

1. 审计与设置中的导出、明文备份和写入失败提示。
2. 已有画像的重新生成、取消和保存。
3. 真实测试会话的审核、发送和回读；发送前由主人确认。

其他状态：

- 第二账号切换：已验收
- 换机恢复：已验收
- 日程 / 待办真实写入：暂缓
- Intel Mac 实机：未验收

## 7. 已知限制

- macOS DWS 尚需验证从 `1.0.66` 升级到 `1.0.70` 后恢复监听。
- Homebrew DWS 升级路径尚未实机验证。
- Agent 系统账户隔离不做，接受同用户运行风险。
- 前端 lint 仍有既有 React effect 警告。
- 公开发布未签名。

## 8. 接手检查

```sh
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo fmt --all -- --check
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo clippy --locked --workspace --all-targets -- -D warnings
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo test --locked --workspace
npm --prefix client run test
npm --prefix client run build
npm --prefix client run lint
node scripts/check-docs.mjs
```

历史交接见 `docs/archive/2026-11-30-handoff-full.md`。

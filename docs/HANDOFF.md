# 当前交接

状态：当前事实
最后核对：2026-12-01
适用版本：`v0.1.1` 开发者预览版

## 1. 当前结论

macOS 开发者预览版已完成并可运行，Windows 保持已有开发者预览能力。当前代码、测试和 macOS 安装包已完成收尾；公开发布仍阻塞于代码签名和自动更新通道。

## 2. 当前环境

- 分支：`main`
- Rust：139 项测试通过，其中 `twin-service` 117 项
- 前端：Vitest 65 项通过，覆盖率以最新命令输出为准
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
- 记忆候选、查询、冲突处理、SQLCipher 主库、加密媒体和加密分卷导出/导入；长期存储主人已验收（2026-12-01）
- 对话记录图片去重：正文图片优先，`resourceRefs` 仅兜底；主人已验收
- 自动回复默认关闭、白名单、群聊总开关、等待时间、中文回复、异常停机、审计和频率保护
- 任务多步骤计划、工具参数确认、执行失败停止、改稿学习、表达校准
- 今天 / 收件箱 / 我的表达 / 自动化信息架构；我的表达默认进入关系图，点击人设进入表达工作台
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

1. 自动回复默认关闭；开启需要先完成 20 条高质量样本和 10 条模拟测试。
2. 白名单、群聊总开关、@ 我、等待时间和中文回复是否符合预期。
3. 对话阶段只生成任务，不调用写工具；任务计划、工具参数和一次确认是否正确。
4. 发送成功后才标记已读，失败不重试并暂停会话。
5. 已有画像的重新生成、取消、历史和试一句校准。

其他状态：

- 第二账号切换：已验收
- 换机恢复：已验收
- 长期存储：已验收（2026-12-01）
- 日程 / 待办真实写入：暂缓
- Intel Mac 实机：未验收

## 7. 已知限制

- macOS DWS 尚需验证从 `1.0.66` 升级到 `1.0.70` 后恢复监听。
- Homebrew DWS 升级路径尚未实机验证。
- Agent 系统账户隔离不做，接受同用户运行风险。
- 前端 lint 退出成功，仍有既有 React effect 警告。
- 自动回复、真实工具执行和任务计划尚未完成主人真实钉钉验收。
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

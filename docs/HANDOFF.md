# 当前交接

状态：当前事实
最后核对：2026-12-08
适用版本：`v0.1.1` 开发者预览版

## 1. 当前结论

`codex/product-ia-v2` 分支已完成产品信息架构 v2 的代码收尾、测试和 macOS 构建。当前进入首次安装与真实功能验收阶段；公开发布仍阻塞于代码签名和自动更新通道。

## 2. 当前环境

- 分支：`codex/product-ia-v2`
- Rust：144 项测试通过，其中 `twin-service` 122 项
- 前端：Vitest 78 项通过，覆盖率以最新命令输出为准
- Windows 自动验证脚本：48 个断言
- Codex：`0.171.0-alpha.13.2`
- Windows DWS：`v1.0.70`
- macOS DWS：本机 npm 安装 `v1.0.66`，检测到 `1.0.70` 可升级
- macOS 最低版本：11.0
- 本地安装和数据：已删除；DWS CLI 保留
- 最新 Apple 芯片 DMG：`client/src-tauri/target/release/bundle/dmg/Lawliet Digital Twin_0.1.1_aarch64.dmg`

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
- 收件箱 / 任务 / 分身 / 设置信息架构；收件箱默认进入，分身默认进入习惯与记录总览
- 收件箱学习闭环、任务默认简化、2 条备选草稿、会话画像显示名称
- 全局人设初始化支持配置会话数量、每会话消息数和个人偏好；生成后可查看草案，失败可重试或修改设置
- 全局可读性调整：所有可见文字最小 12px、正文 15px、系统 sans 字体基线；分身页保留 4 条习惯摘要和关系图入口
- 页面仅保留顶部 Header
- 前端和后端单元测试基线

### 3.1 本轮实现对齐（2026-12-08）

| 能力 | 当前实现 | 代码入口 | 状态 |
|---|---|---|---|
| 全局人设初始化配置 | `POST /api/v1/persona/bootstrap` 接收 `conversation_limit`、`message_limit`、`personal_preferences`；默认 20 / 30 / 空；正整数不自动截断 | `client/src/pages/PersonaPanel.tsx`、`client/src/lib/api.ts`、`crates/twin-service/src/persona.rs`、`crates/twin-service/src/main.rs` | 自动测试通过；待主人功能验收 |
| 草案预览与应用 | 生成完成后显示“查看草案”，弹窗展示全局人设字段和会话画像；确认后再“应用草案” | `client/src/pages/PersonaPanel.tsx`、`GET /api/v1/persona/bootstrap` | 自动测试通过；待主人功能验收 |
| 失败重试 | 失败后“重试”复用上次配置，“修改设置”重新打开配置弹层 | `PersonaPanel.tsx`、`PersonaBootstrapStore` | 自动测试通过；待主人功能验收 |
| 个人偏好 | 独立字段保存到 `GlobalPersona.personal_preferences`，生成提示词中作为最高优先级明确规则 | `persona.rs`、`main.rs`、`PersonaPanel.tsx` | 自动测试通过；待主人功能验收 |
| 全局可读性 | 所有可见文字最小 12px；正文 15px；系统 sans；分身页习惯默认 4 条，关系图摘要化 | `client/src/index.css`、`client/src/styles/theme.css`、`AppShell.tsx`、`TwinOverview.tsx` | 自动测试和构建通过；待主人视觉验收 |

当前未实现：手动勾选具体会话、按天时间范围、硬上限截断。当前“范围”是会话数量和每会话消息数量；实际读取不足时以 DWS 返回为准。

## 4. 当前产物

Apple 芯片 DMG：

```text
client/src-tauri/target/release/bundle/dmg/Lawliet Digital Twin_0.1.1_aarch64.dmg
SHA256 789a97acfa7ef86794c264aa47c54dafa92d2da52f2ac10e6c255322e49be0ca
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

1. 新账号首次安装、DWS 登录、模型配置和首次人设生成。
2. 初始化配置、个人偏好、失败重试和修改设置是否符合预期。
3. 收件箱消息、主草稿、2 条备选和修改后学习是否正确。
4. 分身页是否显示真实联系人名称、个人样本和全局规则是否可删除。
5. 任务页默认简化、高级计划按需展开是否正常。
6. 自动回复默认关闭；白名单、@ 我、等待时间和停机规则是否符合预期。
7. 真实发送、回读、任务执行和审计是否正常。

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
- 全局可读性调整尚未完成主人视觉验收。
- 初始化暂不支持手动勾选具体会话和按天时间范围。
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

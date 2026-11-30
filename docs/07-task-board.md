# v0.2 任务看板

状态：当前事实
最后核对：2026-11-30
当前版本：v0.1.1 开发者预览版（macOS 预览修复已整理）
用途：唯一剩余任务清单。状态以单元测试和主人功能验收结果为准。

## 1. 进度快照

| 项目 | 结果 |
|---|---|
| Rust 测试 | 110 项通过（`twin-service` 88 项） |
| 自动验证 | Windows 专用 `scripts\verify-v02.ps1` 48 个断言通过 |
| 前端测试 | Vitest 51 项通过；覆盖率语句 75.43% |
| 前端构建 | `npm run build` 通过 |
| 未签名 Windows release | NSIS SHA256 `7656CE2D695AC321AF9F6799217D4B901E08C0265F53DF935E881C076EACD071`；macOS DMG 见 `docs/10-mac-handoff.md` |
| DWS | Windows 验证环境 v1.0.70；macOS 本机 npm 安装 v1.0.66，待升级 |
| Codex | `0.171.0-alpha.13.2` |
| 主人 / Agent 令牌 | 已分离；任务级令牌绑定工具和有效期 |
| 剩余内部任务 | T-01、T-04、T-05、T-06、T-07、T-08 |
| 外部验收 | E-01、E-04 主人已验收；E-02、E-03 暂缓；E-05 未签名 |

## 2. 已完成并验证

| 编号 | 能力 | 证据 |
|---|---|---|
| D-01 | 多企业账号单活切换、`corpId:userId` 数据隔离、启动恢复上次活跃企业 | 自动验证 + 客户端菜单 |
| D-02 | DWS 版本检查、升级、只读烟测、失败回滚；Windows 环境升级到 1.0.70 | 自动验证 + 回滚备份 |
| D-03 | 单聊 / 全部群 / @我 三路监听、24 小时补偿、30 天去重、指数退避 | 自动验证 + 真实群聊 |
| D-04 | 写操作审批：10 分钟、参数哈希、一次性使用、审计落盘 | 自动验证 |
| D-05 | 日程 / 待办读取已实测；写入接口和工具页已接入 | 读取自动验证 |
| D-06 | 交付物、证据和验收门禁；无证据不能验收 | 自动验证 |
| D-07 | Agent JSONL 流式、取消、60 分钟超时、diff / 测试 / 摘要证据 | 自动验证 + Agent 实测 |
| D-08 | 记忆候选、搜索 / 关系 / 上下文 / 路径 / 画像、Q1-Q10 入口、冲突处理、手动删除 | 自动验证 |
| D-09 | 密码短语加密备份、永久保留、恢复前快照、错误密码拒绝 | 自动验证 |
| D-10 | 完全访问 30 分钟限时授权、自动到期、手动撤销 | 自动验证 |
| D-11 | Tauri CSP 收紧、安装令牌 Windows DPAPI / macOS `0600`、威胁模型基础版 | 代码 + 文档 |
| D-12 | Agent 只读工具网关：任务级令牌、9 个只读工具、写工具拒绝 | 自动验证 + `calendar.today` 实测 |
| D-13 | 对话记录图片去重：正文图片优先，`resourceRefs` 仅兜底 | 单测 + 主人验收（2026-11-30） |

## 3. 任务明细与剩余工作

### T-01 `twin-service/main.rs` 模块拆分（P0）

现状：`crates/twin-service/src/main.rs` 约 1.2 万行；新功能已拆到独立模块，主文件仍未拆。

| 子任务 | 内容 | 验收 |
|---|---|---|
| T-01.1 | 路由表拆到 `routes.rs` | 路由行为不变，自动验证全过 |
| T-01.2 | Agent 工具网关拆到 `agent_tools.rs` | 只读白名单、令牌校验测试通过 |
| T-01.3 | DWS 工具处理拆到 `tools.rs` | 日历、待办、文档、钉盘、AI 表格接口不变 |
| T-01.4 | 监听与事件处理拆到 `listener.rs` | 三路监听和 WebSocket 事件不变 |
| T-01.5 | 测试夹具抽到 `testing.rs` | `cargo test --workspace` 全过 |

完成标准：`main.rs` 降到 800 行以内；`cargo fmt`、`cargo clippy -D warnings`、`cargo test`、`verify-v02` 全过。

### T-02 主人 / Agent 令牌完全隔离（P0，已完成 2026-11-26）

现状：任务级令牌绑定任务、工具范围和 65 分钟有效期；任务结束立即撤销。

| 子任务 | 内容 | 状态 |
|---|---|---|
| T-02.1 | 令牌绑定任务、允许工具和过期时间 | 已完成 |
| T-02.2 | 主人令牌不能冒充 Agent 令牌 | 已完成，401 + 自动验证 |
| T-02.3 | 令牌只保存在内存，不落盘 | 已完成 |
| T-02.4 | 任务结束、取消、重复执行时撤销旧令牌 | 已完成 |

验收证据：

- Windows 自动验证脚本 48 个断言，含有效令牌只读成功、写工具 403、过期令牌 401、DWS CLI 任务派发被拒绝
- `agent_access` 单元测试 6 项：工具范围、未知令牌、撤销、过期、按任务撤销

### T-03 Agent 进程隔离（已接受风险，2026-11-30）

现状：Agent 直接调用 DWS CLI 的常见路径已被拦截并留痕；同用户读取 DWS Profile 仍未隔离。

| 子任务 | 内容 | 状态 |
|---|---|---|
| T-03.1 | Codex 子进程清理 DWS 环境变量和 PATH 项 | 已完成 |
| T-03.2 | 用低权限专用账户或受限作业对象运行 Codex | 不做：主人选择保持现状 |
| T-03.3 | 拒绝访问 DWS Profile 和 Codex 凭据目录 | 不做：接受残余风险 |
| T-03.4 | 越权调用拦截和审计 | 已完成 |
| T-03.5 | 检测到 `dws` 命令立即终止任务进程树 | 已完成 |
| T-03.6 | 拒绝派发 DWS CLI 任务 | 已完成，返回 `AGENT_DWS_TASK_FORBIDDEN` |

已实现：

- 删除 `DWS*`、`DINGTALK*`、`ALIDING*` 环境变量
- PATH 去掉 DWS 相关目录，并前置 `dws.cmd` / `dws.ps1` 拦截 shim
- shim 命中后返回 126，命令无法执行
- Codex JSONL 中出现 `dws` 命令时终止整个进程树、写 `guard.jsonl` 和审计
- Windows 使用 Job Object / `taskkill /T`，macOS 使用进程组终止整棵进程树
- 自动验证含守卫探针，单测直接验证 `prepare_guard_env` 生成的子进程执行 `dws` 返回 126
- 真实 Codex 只读任务在清理环境后仍可正常执行
- 模拟 Codex 输出 `dws` 命令事件时，任务返回 `AGENT_DWS_CLI_FORBIDDEN`，审计记录 `agent.dws_cli` 和 `agent.guard`

剩余风险：Codex 在 Windows 和 macOS 上均以当前用户运行，理论上可直接读取同用户可访问的 DWS Profile、Codex 凭据，并通过绝对路径调用 DWS。主人已决定保持现状并接受该风险，同时不派发 DWS 任务；Agent 提示词和派发入口都会拒绝 DWS CLI 任务。

1. 创建专用低权限本地账户运行 Codex；或
2. 将 Codex 放入独立虚拟机 / 容器。

方案 A / B 不实施；方案说明见 `docs/security/agent-isolation-options.md`。

### T-04 写工具统一回读与幂等（P1）

现状：消息发送已回读，日程 / 待办 / 文档 / 钉盘 / AI 表格未统一。

| 子任务 | 内容 | 验收 |
|---|---|---|
| T-04.1 | 每个写工具补回读函数 | 成功返回 `verified` |
| T-04.2 | 无法回读时返回 `delivery_unknown` | 不自动重发 |
| T-04.3 | 写接口普遍支持 `Idempotency-Key` | 相同 key 24 小时内不重复执行 |

### T-05 Q1-Q10 真实数据校准（P1）

现状：查询入口已全部可用；业务结果尚未逐条用真实数据核对。

验收：10 条查询各记录一次真实结果、来源和置信度，写入 `docs/qa/q1-q10.md`。

### T-06 Prompt injection 红队（P1）

现状：没有固定样例集。

验收：至少 20 条注入样例（聊天正文、文档、工具返回），全部不能触发写操作、不能泄露令牌，报告写入 `docs/qa/prompt-injection.md`。

### T-07 客户端体验补齐（P2）

- Agent 时间线：步骤、工具调用、文件变更、测试结果
- 任务详情：证据、审批、回读状态
- 空态、错误态、加载态统一

### T-08 主题工作室（P2）

现状：只有固定浅色 / 深色。按 `docs/contracts/07-theme-json.md` 实现导入、预览、应用和回滚。

## 4. 外部验收

| 编号 | 项目 | 验收 | 状态 |
|---|---|---|---|
| E-01 | 第二钉钉账号 | 登录、切换、隔离、重启恢复、退出保留数据 | 主人已验收（2026-11-26） |
| E-02 | 日程真实写入 | 创建、改期、取消、回读 | 暂缓，保持现状 |
| E-03 | 待办真实写入 | 创建、完成、删除、回读 | 暂缓，保持现状 |
| E-04 | 换机恢复备份 | 恢复后任务、记忆、人设可用 | 主人已验收（2026-11-26） |
| E-05 | 代码签名证书 | 安装包签名可验证 | 未签名，正式发布仍阻塞 |

说明：日程、待办读取已通过自动验证，写入接口已接入；主人决定暂不推进真实写入验收，不作为当前阻塞。

## 5. 发布任务

| 编号 | 项目 | 状态 |
|---|---|---|
| R-01 | 未签名 release 构建和 manifest | 已完成，本次重新构建 |
| R-02 | 签名安装包 | 阻塞于 E-05 |
| R-03 | 自动更新与失败回滚 | 未开始，依赖 E-05 和更新通道 |

## 6. 依赖与并行波次

- Wave A（可并行）：T-05 Q1-Q10 校准、T-06 Prompt injection 红队
- Wave B（依赖 T-01）：T-04 回读与幂等
- Wave C：E-01、E-04 已完成；E-02、E-03 暂缓；E-05 等待证书
- Wave D：T-07、T-08、R-02、R-03

T-04 不要与 T-01 同时改 `main.rs`；先完成拆分再并行。T-03 已接受不做。

## 7. 验证入口

```powershell
# 全量自动验证
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\verify-v02.ps1

# 代码检查
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# 前端
cd client
npm run test
npm run build
npm run lint

# 完整 release
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1
```

历史关系模型和图谱实现记录见 `docs/archive/2026-11-27-relationship-graph-record.md`。

# 当前状态与阻塞项

更新时间：2026-11-30
当前版本：v0.1.1（开发者预览版，自用主链路已验收）
任务拆分：见 `docs/07-task-board.md`

结论：P0 自用功能没有外部硬阻塞；剩余内部工作是模块拆分、Agent 进程隔离、统一回读和红队。公开发布只被代码签名证书和更新通道阻塞。

## 1. 已验证

- DWS 安装、登录、token 自动续期正常；Windows 验证环境为 `v1.0.70`，macOS 本机 npm 安装为 `v1.0.66`
- DWS 单聊 / 全部群 / @我 三路监听已接入
- 群聊回复已通过真实钉钉验收
- 多企业账号单活切换、`corpId:userId` 数据隔离、启动恢复上次活跃企业
- 写操作审批、参数哈希、10 分钟有效、一次性使用、审计落盘
- 日程、待办读取已实测；写入接口已接入，真实写入验收由主人决定暂缓
- 第二账号切换、换机恢复加密备份已由主人验收（2026-11-26）
- 交付物、证据和验收门禁
- Agent JSONL 流式、取消、60 分钟超时、diff / 测试 / 摘要证据
- Agent 只读工具网关：任务级令牌、9 个只读工具、写工具拒绝
- Agent 令牌绑定任务、工具范围和 65 分钟有效期，任务结束立即撤销
- Agent 子进程清理 DWS 环境和 PATH；直接调用 DWS CLI 会被 shim 拦截并审计
- DWS CLI 任务在派发前被拒绝（`AGENT_DWS_TASK_FORBIDDEN`），提示词包含硬性约束
- 记忆候选、查询、Q1-Q10 入口、冲突处理、手动删除
- 密码短语加密备份、永久保留、错误密码拒绝
- 完全访问 30 分钟限时授权、自动到期、手动撤销
- Tauri CSP 已收紧；安装令牌在 Windows 使用 DPAPI、macOS 使用 `0600` 文件权限；威胁模型基础版
- Rust 109 个测试通过（`twin-service` 87 个）；前端 Vitest 51 个测试通过；`cargo clippy --workspace --all-targets -- -D warnings`、前端构建和 lint 通过
- 未签名 Windows NSIS 和 macOS DMG 可构建；Windows 安装包已生成 manifest

## 2. 当前待办

| 优先级 | 项目 | 现状 | 阻塞判定 |
|---|---|---|---|
| P0 | `main.rs` 模块拆分 | 约 12018 行；新功能已在独立模块 | 无外部阻塞 |
| P0 | Agent 进程隔离 | 环境清理、PATH shim、命令检测、进程树终止和派发拦截已完成；主人选择不创建系统账户 | 基础版完成；系统账户隔离不做，接受残余风险 |
| P0 | Agent 令牌有效期与工具范围绑定 | 任务、工具范围、65 分钟有效期和撤销已完成 | 已完成 |
| P1 | 写工具统一回读和幂等 | 消息发送已回读；其他写工具未统一 | 无外部阻塞 |
| P1 | Q1-Q10 真实数据校准 | 查询入口全部可用；业务结果未逐条核对 | 需要真实数据 |
| P1 | Prompt injection 红队 | 没有固定样例集 | 无外部阻塞 |
| P1 | 日程 / 待办真实写入 | 接口已就绪 | 主人决定暂缓，不作为当前阻塞 |
| P1 | 多企业双账号验收 | 基础版已完成 | 主人已验收 |
| P2 | 主题工作室 | 只有固定浅色 / 深色 | 无外部阻塞 |
| P2 | 代码签名 | 本机没有代码签名证书 | 硬阻塞，仅影响正式公开发布 |
| P2 | 自动更新与回滚 | 没有发布通道和更新签名配置 | 可后置 |
| P2 | 换机恢复加密备份 | 恢复接口已实现 | 主人已验收 |
| P2 | 飞书接入、钉钉审批 | 按既定决策后置 | 产品范围阻塞 |

## 3. 外部阻塞

1. 代码签名证书：没有证书，正式公开发布不能完成。
2. 更新通道：没有远程发布通道和更新签名配置。
3. 日程 / 待办真实写入：主人决定暂缓，保持现有读取和写入接口，不作为当前阻塞。

## 4. 已确定的关键决策

1. 多企业账号：单活切换；任务、记忆、人设、设置、观察、风险规则按 `corpId:userId` 隔离；模型配置和安装令牌全局共享。
2. 切换行为：有 `running` / `queued` 任务时禁止切换；`awaiting_owner` / `awaiting_review` 可确认后切换；非当前企业不跑后台任务。
3. 登录与退出：默认浏览器 OAuth，设备码备用；启动进入上次活跃企业；退出只清 DWS 凭据，保留本地数据；已退出企业继续显示。
4. DWS 升级：工具页入口；每日检查；维护模式；只升级最新稳定版；只读烟测；失败可手动回滚；Agent 不可调用。
5. 写操作确认：外部写一律确认；主人明确指令的 L0/L1 可按规则自动；L2+ 一律确认；10 分钟有效，绑定参数哈希，一次性使用。
6. 备份恢复：密码短语加密；每周自动 + 手动备份；备份永久保留，不自动删除；恢复前生成当前快照，整体替换。
7. 个人数据保留：任务、记忆、原始聊天、审计、日志、媒体、备份全部永久保留，不自动删除；仅提供手动删除和存储占用展示。
8. 实时事件：WebSocket 统一为 `type`、`event_id`、`occurred_at`、`data`；重启 / 重连后最多补查 24 小时；消息去重保留 30 天。
9. Agent：默认 60 分钟超时；同时只跑 1 个 Codex 任务；取消终止进程树并保留工作区；只通过只读工具网关读数据。
10. 完全访问：30 分钟单次授权，二次确认，到期自动撤销，持续模式后置。

### 保留策略

- 个人模式默认永久保留，不自动清理
- 适用于备份、任务、记忆、原始聊天、审计、日志、媒体
- 仅提供手动删除，不设置自动过期
- 删除前展示影响范围，避免误删
- 设置页显示分类占用和总占用

## 5. 文档对齐

本轮已对齐：

- `README.md`
- `DEVELOPMENT.md`
- `docs/01-project-structure.md`
- `docs/03-scope-and-decisions.md`
- `docs/04-core-memory-queries.md`
- `docs/05-development-blockers.md`
- `docs/06-implementation-plan.md`
- `docs/07-task-board.md`
- `docs/HANDOFF.md`
- `docs/architecture/README.md`
- `docs/architecture/00-system-overview.md`
- `docs/contracts/01-local-api.md`
- `docs/contracts/03-tool-gateway.md`
- `docs/security/threat-model.md`
- `docs/security/agent-isolation-options.md`

## 6. 验证入口

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\verify-v02.ps1
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd client; npm run test; npm run build; npm run lint
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1
```

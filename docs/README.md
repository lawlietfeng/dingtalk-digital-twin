# 文档索引与维护规则

状态：当前事实
最后核对：2026-12-08
适用版本：`v0.1.1` 开发者预览版

## 1. 文档状态

| 状态 | 含义 |
|---|---|
| 当前事实 | 描述代码、环境或交付物的当前真实状态，需要随代码同步更新 |
| 目标契约 | 描述计划达到的接口或行为，必须明确当前实现差异 |
| 设计稿 | 描述视觉、交互或架构方案，不代表已经实现 |
| 历史记录 | 记录过去决策、验收或交接，不作为当前事实 |
| 已归档 | 已停止维护，只用于追溯 |

## 2. 当前事实快照

| 项目 | 当前值 |
|---|---|
| 版本 | `v0.1.1` 开发者预览版 |
| 分支 | `codex/ui-v2` |
| 平台 | Windows 桌面预览、macOS 11.0+ 桌面预览 |
| 架构 | Windows x64；macOS arm64 / x86_64 |
| 长期存储 | SQLCipher + AES-GCM 媒体 + 当前账号搜索 + 加密导出/增量导入；2026-12-01 已验收 |
| Rust 测试 | 144 项通过，其中 `twin-service` 122 项 |
| 前端测试 | Vitest 80 项通过 |
| 前端覆盖率 | 以最新 `npm run test:coverage` 输出为准 |
| UI 可读性 | 正文 13px；元信息 10–12px；关键文字不低于 11px；系统 sans 字体基线 |
| UI v2 迁移 | AppShell、收件箱、任务、分身、设置外壳已迁移；关系图工具栏单行；智能体/工具/审计详情待迁移 |
| Windows 自动验证 | `scripts/verify-v02.ps1`，48 个断言 |
| Codex | `0.171.0-alpha.13.2` |
| Windows DWS | `v1.0.70` |
| macOS DWS | 本机 npm 安装 `v1.0.66`，待升级 |
| `twin-service/main.rs` | 约 1.2 万行，模块拆分未完成 |
| 签名 | 未签名 |
| 当前发布阻塞 | 代码签名证书、自动更新通道 |

## 3. 事实来源优先级

发生冲突时按以下顺序判断：

1. 当前代码和实际命令输出
2. `AGENTS.md` 中的项目规则
3. 本文档的当前事实快照
4. `docs/05-development-blockers.md`
5. `docs/07-task-board.md`
6. 其他当前事实文档
7. 目标契约、设计稿和历史记录

## 4. 文档地图

### 当前事实

- [项目规则](../AGENTS.md)：测试、验收和交付规则
- [前端规则](../client/AGENTS.md)：界面和前端测试规则
- [README](../README.md)：产品概览和快速开始
- [DEVELOPMENT](../DEVELOPMENT.md)：开发环境、命令和当前限制
- [项目结构](01-project-structure.md)：模块、能力和实现边界
- [当前状态与阻塞项](05-development-blockers.md)：唯一当前状态源
- [实施计划](06-implementation-plan.md)：工作包和剩余阶段
- [任务看板](07-task-board.md)：可执行任务和验收状态
- [当前交接](HANDOFF.md)：最新一次交接
- [macOS 构建和试用](10-mac-handoff.md)：macOS 专用说明

### 架构与契约

- [架构索引](architecture/README.md)
- [系统架构总览](architecture/00-system-overview.md)
- [本地 API 契约](contracts/01-local-api.md)
- [Codex Adapter 契约](contracts/02-codex-adapter.md)
- [Tool Gateway 契约](contracts/03-tool-gateway.md)
- [任务与交付物契约](contracts/04-task-deliverable.md)
- [记忆图契约](contracts/05-memory-graph.md)
- [风险策略契约](contracts/06-risk-policy.md)
- [主题 JSON 契约](contracts/07-theme-json.md)
- [前端界面约束](contracts/08-frontend-ui-constraints.md)
- [本地长期存储](contracts/09-storage.md)
- [自动回复](contracts/10-auto-reply.md)
- [任务与工具 v2](contracts/11-task-and-tools.md)
- [我的表达：多轮模拟与矫正闭环 v1](contracts/12-persona-simulation.md)
- [UI 状态矩阵 v2](contracts/13-ui-state-matrix.md)
- [UI 组件、状态与动效选型 v2](contracts/14-ui-library-stack.md)

### 产品与设计

- [用户旅程](02-user-journey.md)
- [核心记忆查询](04-core-memory-queries.md)
- [关系模型](08-relationship-model.md)
- [数字分身产品终稿](11-final-product-spec.md)
- [图谱视觉设计](09-graph-visual-design.md)

### 安全与质量

- [威胁模型](security/threat-model.md)
- [Agent 进程隔离历史方案](security/agent-isolation-options.md)
- [Q1-Q10 真实数据校准](qa/q1-q10.md)
- [Prompt Injection 红队记录](qa/prompt-injection.md)
- [v1 自动回复与任务终态验收](qa/v1-acceptance.md)

### 历史记录

- [产品决策记录](03-scope-and-decisions.md)
- [UI 刷新研究](ui-refresh-research.md)
- [2026-11-30 完整交接归档](archive/2026-11-30-handoff-full.md)
- [2026-12-01 长期存储验收归档](archive/2026-12-01-storage-acceptance.md)
- [2026-11-27 关系模型与图谱记录](archive/2026-11-27-relationship-graph-record.md)
- [2026-12-08 产品信息架构 v2 调整记录](archive/2026-12-08-product-ia-v2-record.md)
- [2026-12-08 UI v2 交接记录](archive/2026-12-08-ui-v2-handoff.md)

## 5. 维护规则

1. 行为变化时同步更新当前事实文档。
2. API 路由变化时同步更新 API 契约并运行文档检查。
3. 测试数量、覆盖率、版本号和安装包信息只在一个当前事实源维护；其他文档引用该来源，不重复硬编码，并最终以命令输出为准。
4. 历史文档只增加归档说明，不继续写成当前状态。
5. 当前事实文档和契约必须写状态、最后核对时间和适用范围。
6. Windows 和 macOS 的命令、路径、安全措施必须分开描述。
7. 文档检查命令：`node scripts/check-docs.mjs`。

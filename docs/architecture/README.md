# 架构与文档索引

状态：当前事实
最后核对：2026-12-01
适用版本：`v0.1.1` 开发者预览版

## 当前阶段

项目处于自用稳定化阶段，Windows 和 macOS 均已有开发者预览版。当前重点不是增加平台，而是补齐内部质量和发布能力。

## 当前重点

- T-01：拆分 `twin-service/main.rs`
- T-04：写工具统一回读和幂等
- T-05：Q1-Q10 真实数据校准
- T-06：Prompt injection 红队
- T-07：客户端体验补齐
- T-08：主题工作室
- 代码签名、公证和自动更新

日程 / 待办真实写入由主人决定暂缓；Agent 系统账户隔离按主人决定不做。

## 文档

- [系统架构总览](00-system-overview.md)
- [安全威胁模型](../security/threat-model.md)
- [当前状态与阻塞项](../05-development-blockers.md)
- [任务看板](../07-task-board.md)
- [文档索引](../README.md)

## 契约

- [本地 API](../contracts/01-local-api.md)
- [Codex Adapter](../contracts/02-codex-adapter.md)
- [Tool Gateway](../contracts/03-tool-gateway.md)
- [任务与交付物](../contracts/04-task-deliverable.md)
- [记忆图](../contracts/05-memory-graph.md)
- [风险策略](../contracts/06-risk-policy.md)
- [主题 JSON](../contracts/07-theme-json.md)
- [前端界面约束](../contracts/08-frontend-ui-constraints.md)
- [本地长期存储](../contracts/09-storage.md)

契约文档必须在顶部标明“当前事实”“目标契约”或“两者兼有”。当前实现覆盖情况以 `docs/05-development-blockers.md` 和契约顶部状态为准。

## 当前技术方向

```text
客户端：Tauri 2 + React 19 + anime.js + AntV G6
服务端：Rust / Axum
图数据库：Grafeo
Agent：Codex 0.171.0-alpha.13.2
DWS：Windows v1.0.70；macOS 本机 npm v1.0.66
存储：SQLCipher SQLite 主库 + AES-GCM 加密媒体 + Grafeo 内存图
桌面端：Tauri sidecar 启动 twin-service
测试：Rust 144 项；前端 Vitest 78 项
```

## 当前实现边界

已实现：

- 本地 HTTP / WebSocket、安装令牌鉴权
- 任务状态机、交付物、证据、审批、验收和取消
- 单聊 / 群聊消息监听和发送闭环
- 风险引擎、模型配置、人设、会话关系图
- 文档、钉盘、AI 表格、日程和待办工具
- 六个客户端页面、浅色 / 深色主题
- 多企业账号单活切换和账号级数据隔离
- DWS 版本检查、升级、烟测和回滚
- Agent 流式执行、取消、只读工具网关和 DWS 命令拦截
- 记忆候选、Q1-Q10 查询、冲突处理
- 加密备份、恢复、限时完全访问
- Windows NSIS 和 macOS DMG
- Windows DPAPI、macOS `0600` 安装令牌保护

未实现：

- Agent 系统账户隔离（接受残余风险，不做）
- 写工具统一回读和幂等
- Q1-Q10 真实数据校准
- Prompt injection 固定红队集
- 主题工作室
- 代码签名、公证、自动更新
- Intel Mac 实机验收

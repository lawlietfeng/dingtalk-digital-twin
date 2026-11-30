# 架构与契约索引

## 当前阶段

`v0.1.1` 开发者预览版已通过真实群聊验收，当前进入自用稳定化阶段。

当前重点不是继续扩平台，而是补齐：

- `twin-service/main.rs` 模块拆分
- Agent 令牌有效期和工具范围绑定
- Agent 进程级隔离，阻止直接调用 DWS CLI
- 写工具统一回读和幂等
- Prompt injection 红队
- 日程 / 待办真实写入暂缓；代码签名和更新通道待补
- 代码签名和自动更新

## 架构

- [系统架构总览](00-system-overview.md)
- [安全威胁模型](../security/threat-model.md)
- [v0.2 实施计划](../06-implementation-plan.md)
- [v0.2 任务看板](../07-task-board.md)

## 契约

- [本地 API](../contracts/01-local-api.md)
- [Codex Adapter](../contracts/02-codex-adapter.md)
- [Tool Gateway](../contracts/03-tool-gateway.md)
- [任务与交付物](../contracts/04-task-deliverable.md)
- [记忆图](../contracts/05-memory-graph.md)
- [风险策略](../contracts/06-risk-policy.md)
- [主题 JSON](../contracts/07-theme-json.md)
- [前端界面约束](../contracts/08-frontend-ui-constraints.md)

契约文档默认描述目标状态；当前实现覆盖情况以 `docs/05-development-blockers.md` 为准。

## 当前技术方向

```text
客户端：Tauri 2 + React 19 + anime.js + AntV G6
服务端：Rust / Axum
图数据库：Grafeo
Agent：Codex 0.171.0-alpha.13
DWS：Windows 验证环境 v1.0.70；macOS 本机 npm 安装 v1.0.66，待升级
存储：JSON 文件 + Grafeo 内存图 + 本地媒体 / 工作区
桌面端：Tauri sidecar 启动 twin-service
```

## 当前实现边界

已实现：

- 本地 HTTP / WebSocket、安装令牌鉴权
- 任务状态机、持久化、审批、验收、取消
- 单聊 / 群聊消息监听和发送闭环
- 风险引擎、模型配置、人设、会话关系图
- 文档、钉盘、AI 表格基础工具
- 六个客户端页面、浅色 / 深色主题
- 备份导出、托盘提醒、开机自启、Windows NSIS 和 macOS DMG
- 多企业账号单活切换和账号级数据隔离
- 工具页 DWS 版本检查、升级、烟测和回滚
- 日程、待办读取和基础写入
- 写操作审批、审计和证据门禁
- 日程、待办读取和基础写入
- 多企业账号单活切换
- Agent 只读工具网关
- 记忆候选、Q1-Q10 查询、冲突处理
- 加密备份、限时完全访问

未实现：

- Agent 系统账户隔离（环境清理、PATH shim 和命令审计已完成）
- 写工具统一回读和幂等
- 主题工作室
- 代码签名、自动更新

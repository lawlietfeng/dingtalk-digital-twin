# 架构与契约索引

## 架构

- [系统架构总览](00-system-overview.md)

## 契约

- [本地 API](../contracts/01-local-api.md)
- [Codex Adapter](../contracts/02-codex-adapter.md)
- [Tool Gateway](../contracts/03-tool-gateway.md)
- [任务与交付物](../contracts/04-task-deliverable.md)
- [记忆图](../contracts/05-memory-graph.md)
- [风险策略](../contracts/06-risk-policy.md)
- [主题 JSON](../contracts/07-theme-json.md)

## 当前技术方向

~~~text
客户端：Tauri + React + anime.js
服务端：Rust
图数据库：Grafeo（v0.1）；RyuGraph 作为备选
Agent：Codex 作为 v0.1 唯一正式认证 Adapter
DWS：内置 CLI，用户自带应用凭据
~~~

## 下一阶段

1. 冻结契约
2. 安装 Rust 和 C++ 构建环境
3. 创建 Rust workspace
4. 图数据库 PoC
5. 本地 API 和客户端联调

# 开发说明

## 当前状态

已完成：

- Rust workspace
- 核心任务状态机
- 内存版 MemoryStore
- Grafeo MemoryStore 和往返测试
- 任务存储和任务 API
- 任务状态机端到端验证
- WebSocket 事件总线和任务事件推送
- Codex 通过任务 API 执行并进入待验收
- Codex 执行完成后可验收为 completed
- DWS Tool Gateway 消息发送和发送状态查询
- 自测消息通过服务端发送成功
- DWS IM 监听可由服务端启动和关闭
- 监听退出会清理 DWS subscription
- 可选自动把入站消息转为任务提案
- 回复 API 会先标记已读，再发送消息
- 回复成功后进入待验收，可验收为 completed
- 风险引擎和 /api/v1/risk/evaluate
- 默认覆盖身份、承诺、商业和敏感信息风险
- Codex Adapter 检测和命令构造
- DWS JSON 客户端
- 本地 HTTP 服务骨架
- 安装令牌鉴权
- 健康检查、状态、Agent 检测、DWS 状态和记忆统计接口
- 单元测试
- DWS 真实消息、事件、已读和待办烟测

## 环境

- Rust stable / MSVC
- Visual Studio Build Tools
- Node.js
- DWS CLI
- Codex CLI

检查：

~~~powershell
rustc --version
cargo --version
node --version
dws --version
codex --version
~~~

## 运行服务

~~~powershell
cargo run -p twin-service -- --bind 127.0.0.1:38080 --token dev-token --dws-bin "C:\Users\Administrator\AppData\Roaming\npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe"
~~~

## 接口检查

~~~powershell
Invoke-RestMethod http://127.0.0.1:38080/health
Invoke-RestMethod -Uri http://127.0.0.1:38080/api/v1/status -Headers @{ Authorization = "Bearer dev-token" }
Invoke-RestMethod -Uri http://127.0.0.1:38080/api/v1/agents -Headers @{ Authorization = "Bearer dev-token" }
Invoke-RestMethod -Uri http://127.0.0.1:38080/api/v1/dws/status -Headers @{ Authorization = "Bearer dev-token" }
~~~

## 测试

~~~powershell
cargo fmt --all -- --check
cargo test --workspace
~~~

## 当前限制

- Grafeo 已接入 MemoryStore，当前使用内存模式
- WebSocket 事件流已实现基础版本，事件类型仍在扩充
- Tool Gateway 已实现消息发送和状态查询，其他工具仍待实现
- 任务 API 已有基础状态流转和回复闭环，独立审批、证据和交付物模型尚未接入
- Codex Adapter 已接入基础任务执行，流式取消和完整交付证据尚未完成
- Tauri 客户端尚未与 Rust 服务联调
- 真实文档和 AI 表格写入尚未烟测

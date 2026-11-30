# Agent 进程隔离方案（历史方案）

状态：历史记录 + 已接受风险
最后核对：2026-11-30

主人已选择方案 C：保持现状，接受残余风险。当前已完成环境清理、PATH shim、命令检测、进程树终止和 DWS CLI 任务派发拦截；系统账户级隔离不实施。本文最初针对 Windows，macOS 对应风险和处理方式相同，但路径不同。

## 1. 当前风险

Codex 以当前 Windows 用户运行，因此理论上可以：

- 读取 `C:\Users\Administrator\.dws`
- 读取 `C:\Users\Administrator\.codex\auth.json`
- 通过绝对路径调用 `dws.exe`

现有缓解：

- 删除 `DWS*`、`DINGTALK*`、`ALIDING*` 环境变量
- PATH 去掉 DWS 目录并前置 `dws.cmd` / `dws.ps1` shim
- Codex JSONL 出现 `dws` 命令时终止整棵进程树并审计
- 越权尝试写入 `audit.jsonl`

残余风险：绝对路径调用可以在被检测前执行第一条命令。

## 2. 方案 A：专用低权限 Windows 本地账户（推荐）

做法：

1. 创建本地用户 `TwinAgent`，随机密码，使用 DPAPI 存储密码。
2. 只授予：
   - 任务工作区：读写
   - Codex 安装目录：读取和执行
   - Node.js 目录：读取和执行
   - 专用 `CODEX_HOME`：读写
3. 拒绝 `TwinAgent` 访问：
   - `C:\Users\Administrator\.dws`
   - `C:\Users\Administrator\.codex`
   - 主数据目录中的安装令牌和模型 Key
4. 把 Codex 登录态复制到专用 `CODEX_HOME`，由 `TwinAgent` 独立维护。
5. 服务端通过 `CreateProcessWithLogonW` 启动 Codex，保留 stdin/stdout/stderr 管道和 JSONL 流式读取。
6. 提供卸载脚本：删除账户、撤销 ACL、删除专用目录。

优点：同一台机器、无需虚拟机，能真正阻止读取 DWS Profile。
代价：需要创建系统账户和维护密码；首次配置需要一次 Codex 登录。

## 3. 方案 B：虚拟机或容器

做法：在独立 Windows 虚拟机或容器中运行 Codex，只挂载任务工作区和只读工具网关。

优点：隔离最强，DWS 和主人数据完全不进入 Agent 环境。
代价：部署复杂、资源占用高，需要网络转发工具网关。

## 4. 方案 C：保持现状

不做系统级隔离，接受残余风险。

适用：只运行自己编写的任务、不处理不可信外部内容。

## 5. 建议

优先方案 A。实现顺序：

1. 编写账户创建、ACL、Codex Home 初始化和回滚脚本（不自动执行）。
2. 增加 `--agent-isolation account` 配置。
3. 用 `CreateProcessWithLogonW` 替换当前直接 spawn。
4. 验证：
   - Agent 执行 `dws --version` 失败
   - Agent 读取 `%USERPROFILE%\.dws` 失败
   - 正常只读任务和 JSONL 流式仍可用
   - 取消和超时能终止整棵进程树

在主人确认前，不创建系统账户。

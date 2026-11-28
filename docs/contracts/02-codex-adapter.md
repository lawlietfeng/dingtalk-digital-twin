# Codex Adapter 契约 v1

> 状态：目标契约。当前已实现检测、非交互执行、JSONL 流式事件、取消、超时、diff 和测试证据；DWS 环境清理、PATH 拦截和命令审计已完成；系统账户级隔离待补。

## 1. 定位

Codex 是 v0.1 唯一正式认证的任务执行 Agent。

边界：

- Codex 负责代码理解、修改、测试和开发交付
- 核心模型负责意图、记忆、风险和最终回复
- Codex 不直接持有 DWS 凭据
- Codex 不直接向钉钉发消息
- DWS 操作统一通过 Tool Gateway

## 2. 检测

~~~text
codex --version
~~~

最低版本由服务端配置固定，v0.1 记录：

~~~text
codex-cli 0.171.0-alpha.13
~~~

检测结果：

~~~json
{
  "id": "codex",
  "displayName": "Codex",
  "installed": true,
  "version": "0.171.0-alpha.13",
  "capabilities": ["text", "tools", "shell", "file", "jsonl", "resume", "structured_output"]
}
~~~

## 3. 启动

基础命令：

~~~powershell
codex exec --json -s <sandbox> -C <workspace> --skip-git-repo-check
~~~

可选参数：

~~~text
-m, --model <model>
--output-schema <schema.json>
-o, --output-last-message <file>
--ephemeral
--add-dir <dir>
--profile <profile>
~~~

沙箱映射：

| 产品模式 | Codex 参数 |
|---|---|
| 只读 | -s read-only |
| 隔离工作区 | -s workspace-write |
| 完全访问 | -s danger-full-access |

v0.1 默认：

~~~text
workspace-write
~~~

完全访问必须由主人显式开启并二次验证。

## 4. 输入

适配器接收 TaskExecutionRequest：

~~~json
{
  "taskId": "T-20261125-001",
  "workspace": "D:\\lawliet\\workspaces\\task-001",
  "prompt": "实现并测试指定的代码变更",
  "outputSchema": "schemas/code-delivery.schema.json",
  "sandbox": "workspace-write",
  "maxDurationSeconds": 3600,
  "model": null,
  "metadata": {
    "deliverableType": "code_branch",
    "riskLevel": "medium"
  }
}
~~~

Adapter 必须：

- 生成独立工作区
- 不把 DWS 凭据注入环境
- 不注入未授权密钥
- 注入任务级只读工具网关变量：
  - `TWIN_AGENT_TOKEN`
  - `TWIN_TASK_ID`
  - `TWIN_SERVICE_URL`
- 任务结束后立即移除 Agent 令牌
- 记录启动命令的脱敏版本
- 捕捉 stdout JSONL 和 stderr
- 支持取消

## 5. 输出事件

Codex stdout 是 JSONL。适配器需要标准化以下事件：

| Codex 事件 | 标准事件 |
|---|---|
| thread.started | agent.session.started |
| turn.started | agent.turn.started |
| item.completed | agent.item.completed |
| turn.completed | agent.turn.completed |
| error | agent.error |
| process exit | agent.process.exited |

标准事件示例：

~~~json
{
  "type": "agent.item.completed",
  "taskId": "T-20261125-001",
  "itemType": "agent_message",
  "text": "实现完成",
  "occurredAt": "2026-11-25T21:30:00+08:00"
}
~~~

turns 完成后必须保存：

- thread_id
- usage
- 最终消息
- 退出码
- stderr 摘要
- 工作区 diff
- 测试结果

## 6. 错误处理

规则：

- 非零退出码视为失败
- stderr 的 WARN 不直接视为失败
- 必须保存脱敏后的 stderr
- 超时、取消和进程崩溃单独分类
- 不自动重试
- 不静默切换 Agent
- 失败后保存工作区现场和日志

错误码：

~~~text
AGENT_NOT_INSTALLED
AGENT_VERSION_UNSUPPORTED
AGENT_START_FAILED
AGENT_AUTH_REQUIRED
AGENT_TIMEOUT
AGENT_CANCELLED
AGENT_PROCESS_CRASHED
AGENT_OUTPUT_INVALID
AGENT_CAPABILITY_MISMATCH
~~~

## 7. 取消

取消顺序：

~~~text
停止接收新输入
-> 请求 Codex 优雅退出
-> 超时后终止进程树
-> 保存现场
-> 生成待主人接管状态
~~~

Windows 上必须使用 Job Object 或等价机制确保子进程树一起终止。

## 8. 结构化交付

v0.1 至少支持：

- 最终文本
- 变更文件列表
- diff 摘要
- 测试命令和结果
- 未解决问题
- 风险说明
- 回滚点

## 9. 验收

Codex Adapter v0.1 通过条件：

- 能检测版本
- 能启动非交互任务
- 能解析 JSONL
- 能保存 thread_id
- 能取消任务
- 能捕获非零退出
- 能在隔离工作区产出代码变更
- 能生成结构化交付
- 不接触 DWS 凭据

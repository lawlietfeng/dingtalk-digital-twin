# 项目开发规矩

本文件约束本仓库内的开发、测试和交付。更具体的界面约束见 `client/AGENTS.md` 和 `docs/contracts/08-frontend-ui-constraints.md`。

## 测试边界

1. 默认使用单元测试验证逻辑，不把真实功能验收当作开发完成标准。
2. 真实钉钉收发、DWS、模型调用、桌面交互、安装包、跨账号和跨设备验收由主人负责。
3. 除非主人明确要求，否则不发送真实消息、不调用真实模型、不升级 DWS、不操作用户数据。
4. 只有主人明确要求时，才运行端到端、集成、真机或真实数据测试。

## Bug 修复

1. 修复前必须定位到具体数据流、代码路径或运行状态，并给出可验证的根因证据；禁止只根据现象修改 UI 或增加兜底。
2. 可以只读检查本地缓存、日志和运行状态来定位数据问题；不得修改用户数据，不得在文档或回复中暴露原始敏感内容。
3. 修复应作用在问题产生的边界，优先选择最小且可验证的改动，不为单一问题提前引入复杂架构。

## 热更新与验收

1. 任何影响运行时的代码或配置修改完成后，由 Agent 完成热更新：运行对应检查和测试，重建并重启开发服务，确认只有一个开发实例，服务端口和客户端就绪后置于前台，再让主人直接验收。
2. 已有热更新会话正常时优先复用；需要重启时先停止旧实例。macOS 使用当前可用的 `DEVELOPER_DIR` 启动 `npm --prefix client run dev:hot`。
3. 纯文档修改不重启开发窗口，但必须确认现有热更新会话仍正常。
4. 自动化测试通过不代表真实功能验收通过。影响用户行为的修改在主人验收前只能标记“待主人功能验收”。
5. 主人确认通过后，再更新当前事实文档、任务看板和验收日期；未验收前不得写成“已完成并验收”。

## 构建规则

1. 安装包可以在本地目标平台或 GitHub Actions 原生平台 Runner 构建。
2. Windows 安装包使用 Windows 环境构建，macOS 安装包使用 macOS 环境构建。
3. 不使用 macOS 交叉编译 Windows 安装包。

## 后端测试

- 使用 Rust 内置 `#[cfg(test)]` 和 `#[test]` / `#[tokio::test]`。
- 私有逻辑优先拆成纯函数测试；文件存储使用临时目录。
- 测试不得依赖真实网络、DWS 进程、API Key、系统账户或仓库外数据。
- 新功能至少覆盖成功和失败路径；Bug 修复必须补回归测试。

## 前端测试

- 使用 Vitest、React Testing Library、jest-dom 和 jsdom。
- 测试文件与源码放在同一目录，命名为 `*.test.ts` 或 `*.test.tsx`。
- API、Tauri、时间、随机数、动画和浏览器能力必须 Mock。
- 组件测试只验证用户可见行为，不依赖 CSS、截图或真实桌面窗口。
- 纯逻辑优先测试；难以测试时先拆分纯函数或适配层，不直接引入端到端测试。

## 完成标准

后端：

```sh
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo fmt --all -- --check
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo clippy --locked --workspace --all-targets -- -D warnings
DEVELOPER_DIR=/Library/Developer/CommandLineTools cargo test --locked --workspace
```

前端：

```sh
npm --prefix client run test
npm --prefix client run build
npm --prefix client run lint
```

文档：

```sh
node scripts/check-docs.mjs
```

- 修改 API、测试、版本、平台行为或当前任务状态时，必须同步当前事实文档。
- 无法单元测试的部分必须明确标注“待主人功能验收”。
- 不得声称已经完成真实功能验收。
- 交付时说明新增和修改的测试、实际运行的命令、未覆盖范围。

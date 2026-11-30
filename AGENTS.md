# 项目开发规矩

本文件约束本仓库内的开发、测试和交付。更具体的界面约束见 `client/AGENTS.md` 和 `docs/contracts/08-frontend-ui-constraints.md`。

## 测试边界

1. 默认使用单元测试验证逻辑，不把真实功能验收当作开发完成标准。
2. 真实钉钉收发、DWS、模型调用、桌面交互、安装包、跨账号和跨设备验收由主人负责。
3. 除非主人明确要求，否则不发送真实消息、不调用真实模型、不升级 DWS、不操作用户数据。
4. 只有主人明确要求时，才运行端到端、集成、真机或真实数据测试。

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

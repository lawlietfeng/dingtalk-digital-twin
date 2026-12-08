# 2026-12-08 UI v2 交接记录

状态：历史记录
最后核对：2026-12-08
适用分支：`codex/ui-v2`
适用版本：`v0.1.1` 开发者预览版

## 1. 当前结论

UI v2 已完成应用外壳和主要页面外壳迁移：

- AppShell
- 收件箱
- 任务
- 分身
- 设置

智能体、工具和审计详情仍保留旧样式，状态库迁移尚未开始。真实视觉、桌面交互和真实钉钉功能验收由主人负责。

## 2. 已实现

### 应用外壳

- 左侧活动栏 56px
- 工作区顶栏 48px
- 搜索 / 命令入口
- A 静默工作台 + B 石墨控制台
- 主强调色 `#AED0EE`
- 主按钮深色文字 `#173A57`
- 最小窗口宽度 1440，最小高度 800

### 收件箱

- 队列 + 详情 + 右侧上下文三栏
- 上下文 / 证据 / 审计切换
- 关系与记忆
- 当前风险
- 快捷操作
- 固定回复区和审批栏
- 空状态、加载状态、搜索无结果状态

### 任务

- 任务队列 + 详情双栏
- 固定详情头部
- 证据与权限右侧抽屉
- 执行计划、Agent 执行、证据
- 固定审批栏

### 分身

- 148px 可折叠二级菜单
- 折叠后 56px
- 习惯与记录 / 表达校准 / 关系图 / 运行设置
- 关系图工具栏单行
- 深度查询、从聊天学习、Q1–Q10 收进“更多”
- Q1–Q10 标记为“记忆检查”

### 设置

- 148px 可折叠二级菜单
- 自动回复 / 模型 / 工具与权限 / 审计
- 设置内容区贴住菜单分隔线
- 统一 Switch
- 统一表单、状态 badge 和按钮

### 视觉修复

- 移除关系与记忆里多余的文字头像
- 文字头像统一垂直居中
- 审计操作记录改为居中状态点
- 设置页左侧菜单与内容之间不再有灰色空隙
- 关系图工具栏不再换行

## 3. 验证结果

```text
前端测试：80 项通过
前端构建：通过
前端 lint：通过，保留既有 warning
文档检查：38 份文档，137 条 API 路由通过
Vite：127.0.0.1:5173 正常
本地服务：127.0.0.1:38080 正常
热更新实例：1 个
```

## 4. 当前代码入口

- `client/src/styles/ui-v2.css`
- `client/src/components/AppShell.tsx`
- `client/src/pages/Tasks.tsx`
- `client/src/pages/TaskCenter.tsx`
- `client/src/pages/Memory.tsx`
- `client/src/pages/TwinOverview.tsx`
- `client/src/pages/Automation.tsx`
- `client/src/components/ui/StateView.tsx`
- `client/src-tauri/tauri.conf.json`
- `docs/contracts/08-frontend-ui-constraints.md`
- `docs/contracts/13-ui-state-matrix.md`
- `docs/contracts/14-ui-library-stack.md`

## 5. 未完成

- 智能体页详情样式
- 工具页详情样式
- 审计页详情样式
- TanStack Router 实际迁移
- TanStack Query 服务端状态迁移
- Zustand UI 状态迁移
- XState 草稿 / 任务 / 自动回复状态机迁移
- React Hook Form + Zod 表单迁移
- Radix UI / cmdk / Sonner / Motion 实际接入
- 真实钉钉、DWS、模型和桌面交互验收

## 6. 下一步建议

1. 完成智能体、工具、审计详情样式。
2. 迁移 TanStack Router 和 TanStack Query。
3. 用 Zustand 收敛 UI 状态。
4. 用 XState 建模草稿、任务和自动回复。
5. 接入 Radix UI、cmdk、Sonner、Motion。
6. 主人完成真实功能验收后删除旧 UI 样式。

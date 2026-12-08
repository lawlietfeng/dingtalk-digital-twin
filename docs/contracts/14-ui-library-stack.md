# UI 组件、状态与动效选型 v2

状态：目标契约
最后核对：2026-12-08
适用范围：`client/` 下所有 React / Tauri WebView 界面

## 1. 核心栈

| 层 | 库 | 版本 | 许可证 |
|---|---|---:|---|
| 图标 | Lucide | `1.89.0` | ISC |
| 服务端状态 | TanStack Query | `5.108.6` | MIT |
| 客户端 UI 状态 | Zustand | `5.1.0` | MIT |
| 运行时校验 | Zod | `4.6.7` | MIT |
| 关键流程状态 | XState | `5.33.5` | MIT |
| 表单 | React Hook Form | `7.93.0` | MIT |
| 路由 | TanStack Router | `1.171.0` | MIT |
| 无障碍组件 | Radix UI | `1.8.4` | MIT |
| 命令面板 | cmdk | `1.1.1` | MIT |
| Toast | Sonner | `2.0.8` | MIT |
| 可调整面板 | react-resizable-panels | `4.27.2` | MIT |
| 长列表 | TanStack Virtual | `3.14.32` | MIT |
| 拖拽 | dnd-kit | `6.3.1` | MIT |
| 错误边界 | react-error-boundary | `6.1.7` | MIT |
| 快捷键 | tinykeys | `4.0.1` | MIT |
| UI 动效 | Motion | `15.0.1` | MIT |
| 数据动效 | anime.js | `5.0.0` | MIT |

## 2. 状态边界

```text
Server State    -> TanStack Query
UI State        -> Zustand
Workflow State  -> XState
Form State      -> React Hook Form
Validation      -> Zod
```

XState 只用于：

- 草稿生命周期
- 任务执行
- 自动回复

不用于主题、导航、折叠、筛选等简单 UI 状态。

## 3. 动效边界

| 场景 | 实现 |
|---|---|
| 页面切换 | Motion |
| 侧栏折叠 / 展开 | Motion |
| 右侧抽屉 | Motion |
| 命令面板 | Motion |
| Toast | Motion |
| 列表增删 | Motion |
| 关系图 | anime.js |
| 数字 / 进度 / 时间线 | anime.js |
| hover / focus | CSS |

统一遵守：

- `prefers-reduced-motion`
- 120ms / 180ms / 240ms 时长
- 不做无意义循环动画
- 动效不阻塞操作

## 4. 图标

- 统一使用 Lucide
- 升级到 `1.89.0`
- 建立语义图标映射
- 品牌图标使用本地 SVG 或 Simple Icons
- 不混用 Tabler、Phosphor 等第二套通用图标库

## 5. 组件规则

- Radix 负责行为和无障碍
- 本地组件负责视觉
- 不整套引入 Ant Design、MUI、shadcn 模板
- 命令面板使用 cmdk
- Toast 使用 Sonner
- 长列表使用 TanStack Virtual
- 三栏拖拽使用 react-resizable-panels
- 任务排序使用 dnd-kit
- 页面错误使用 react-error-boundary
- 全局快捷键使用 tinykeys

## 6. 不采用

- Redux Toolkit
- Jotai
- React Spring
- GSAP
- Lottie
- AutoAnimate
- 完整 UI 框架

## 7. 迁移顺序

1. AppShell
2. 收件箱
3. 状态组件
4. 任务
5. 分身
6. 设置与审计
7. 删除旧 UI

## 8. 验收

- 单元测试、构建、lint 通过
- 键盘和屏幕阅读器可用
- 暗色主题完整
- 真实钉钉、DWS、模型和桌面交互由主人验收

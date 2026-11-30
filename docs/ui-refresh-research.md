# 桌面应用 UI 刷新研究（历史）

状态：历史记录
归档说明：本文记录 Windows 阶段的 UI 研究，不描述当前 macOS 界面，不作为当前实现依据。

- 核对时间：2026-11-27（Asia/Shanghai）
- 项目：Lawliet / 钉钉数字分身
- 技术栈：Tauri 2 + React 19 + Windows 桌面端
- 当前依赖：@tauri-apps/api 2.12.5、@tauri-apps/cli 2.12.6、lucide-react 1.81.0、animejs 4.5.0
- 研究范围：任务队列、消息确认、应用外壳、图标和微交互
- 本文只给研究和实施方案，不改业务代码

## 1. 结论先行

### 1.1 推荐方向

把当前“带纸张纹理、渐变、玻璃感、圆角卡片”的网页式视觉，改成 **Windows 生产力应用式的中性、分层、固定工作区**。

核心不是增加装饰，而是减少装饰：

- 顶部只保留一层紧凑的应用导航，不再叠加页面标题、说明性 eyebrow、多个状态胶囊。
- 任务页固定为“窄队列 + 宽详情”的双栏工作区，队列和详情各自滚动。
- 任务队列从“卡片列表”改成“高密度列表”，一行只保留标题、来源/时间、状态。
- 详情区成为视觉中心，消息正文、草稿、确认动作占据主要面积。
- 主要操作固定在详情底部，不需要滚动后才找到按钮。
- 动效只用于状态变化、层级切换和操作反馈，不做持续装饰。

### 1.2 五项明确建议

1. **导航缩短为 5 项**：任务、记忆、智能体、审计、工具。去掉独立“首页”，让任务页成为默认首页；品牌图标点击可回首页。
2. **保留现有 Lucide，不新增图标库**。项目已经使用 `lucide-react@1.81.0`，继续统一使用它最省成本、视觉也足够接近 Windows 线性图标。
3. **先优化内容布局，再考虑无边框标题栏**。如果直接去掉原生标题栏却没有补齐系统行为，应用会更像套壳网页，问题不会自动消失。
4. **材质从简**：默认使用不透明中性色和 1px 边框；Mica 只作为可选的 Windows 11 基础层；Acrylic 只用于临时浮层，不铺满主窗口。
5. **不新增动画库**。现有 `animejs@4.5.0` 加 CSS 过渡已足够；仅当确实需要 3 个以上状态动效图标时，再考虑 `@animateicons/react`。

## 2. 当前界面为什么仍像网页

以下是基于当前实现的观察，不是视觉审美争论。

| 当前现象 | 造成的感知 | 建议 |
|---|---|---|
| 正文字体使用 serif，叠加纸张噪点、径向渐变和半透明卡片 | 更像编辑型网站或品牌落地页，不像桌面工具 | UI 字体改为 Segoe UI Variable 系统栈，去掉纸纹和大面积渐变 |
| 顶部 6 个胶囊式 tab，外加品牌副标题、连接状态、运行状态、主题、头像 | 信息层级过多，顶部像网页导航条 | 收成 5 个图标加短标签；辅助状态移到 28px 底部状态栏或账号菜单 |
| 页面级大标题、eyebrow、筛选工具栏分别占行 | 垂直空间被重复信息消耗 | 去掉页面级 eyebrow；任务页只保留一条命令栏，详情标题进入详情面板 |
| 任务队列每行有图标、标题、元信息、草稿点、状态徽章、右箭头 | 窄栏里信息过载，扫读速度下降 | 每行只保留：状态图标、单行标题、来源/时间；其他信息放详情 |
| 详情区由多个大圆角 `detail-block` 卡片组成 | 内容被切碎，焦点分散 | 用一个连续的内容面板，用分隔线和标题分组，减少嵌套卡片 |
| 当前有许多 360ms、400ms、500ms、520ms 的颜色过渡 | 操作感和应用感变弱，界面显得拖沓 | 统一采用 83ms / 167ms / 250ms 的 Fluent 动效时长 |
| 动效主要集中在页面进入和状态脉冲 | 有动效但不服务于操作反馈 | 把动效放到选中、切换、确认、成功、失败等关键节点 |
| 应用内容在页面中居中、整体滚动 | 更像网页 | 应用外壳固定，任务队列和详情独立滚动，正文不产生整页滚动 |

相关文件：

- `client/src/components/AppShell.tsx`
- `client/src/pages/Tasks.tsx`
- `client/src/styles/theme.css`
- `client/src/lib/motion.ts`

## 3. Windows 桌面生产力应用的设计依据

### 3.1 应用外壳和顶部导航

Windows 的 `NavigationView` 支持顶部和左侧两种顶层导航。官方建议顶部导航用于：

- 顶层导航项为 5 个或更少；
- 需要把所有导航项同时展示；
- 希望给内容更多空间；
- 图标本身不足以清楚表达分类。

来源：[NavigationView](https://learn.microsoft.com/en-us/windows/apps/design/controls/navigationview)、[Navigation basics](https://learn.microsoft.com/en-us/windows/apps/design/basics/navigation-basics)

因此本项目更适合：

- `任务`、`记忆`、`智能体`、`审计`、`工具` 五项；
- 每一项使用“16px 图标 + 2~3 个中文字”；
- 激活状态使用 2px 下划线或左侧短指示条，不使用整块胶囊；
- 标签始终可见，图标只负责辅助识别，不替代文字；
- 品牌区缩小，只保留 20~24px 标志和 14px 产品名。

Windows 还明确给出“顶部导航和命令放在同一行，可以最大化内容纵向空间”的模式，并建议在包含搜索或人员头像时把标题栏增高到 48px。这里的落地建议是：

- 应用顶部栏高度：48px；
- 左侧：品牌；
- 中部：5 个顶层导航；
- 右侧：运行/暂停、账号和窗口控制；
- 其余系统状态放入底部状态栏。

来源：[App silhouettes](https://learn.microsoft.com/en-us/windows/apps/design/basics/app-silhouette)、[Windows app title bar](https://learn.microsoft.com/en-us/windows/apps/design/basics/titlebar-design)

### 3.2 任务页采用 List/Details 模式

Windows 官方把“左侧列表 + 右侧详情”定义为 List/details pattern，常用于邮件和通讯录，并推荐：

- 641epx 及以上使用并排布局；
- 更窄时改为上下堆叠。

当前窗口最小宽度是 960px，因此桌面端应始终使用并排布局。

来源：[List/details pattern](https://learn.microsoft.com/en-us/windows/apps/design/controls/list-details)

建议尺寸：

| 区域 | 建议值 | 说明 |
|---|---:|---|
| 顶部应用栏 | 48px | 品牌、顶层导航、账号和窗口控制 |
| 任务命令栏 | 40~44px | 筛选、搜索、新建任务 |
| 队列宽度 | `clamp(288px, 22vw, 320px)` | 1440px 窗口约 320px，960px 窗口约 288px |
| 队列分隔 | 16px | 两栏之间的间距 |
| 队列行高 | 56~64px | 单行标题 + 单行来源/时间 |
| 详情内边距 | 20~24px | 比当前大面板更紧凑 |
| 底部操作栏 | 56px | 固定确认/发送/编辑动作 |
| 底部状态栏 | 28px | DWS、模型、同步等低频状态 |

在 1440px 窗口中，详情区应约为 1000px，而不是和队列争夺宽度；在 960px 窗口中，详情仍有约 600px 可用。

### 3.3 队列应像列表，不像卡片墙

任务队列是扫描工具，不是内容展示页：

- 去掉每一行独立的圆角卡片背景，改用整块表面 + 行分隔；
- 行内只保留状态图标、标题、来源/时间和一个必要的未读/草稿提示；
- 状态徽章、风险、交付物、更新时间等移到详情；
- 去掉右箭头，当前选中态和详情内容已经足够；
- 选中态使用浅色整行背景 + 左侧 2px 强调条；
- 行高 56~64px，目标是一屏显示 10~12 条任务。

这样队列只需要 288~320px，既保留上下文，又不压缩详情。

### 3.4 详情区要成为唯一主内容

详情区应优先展示用户此刻要处理的消息和确认动作：

1. 固定详情头部：状态、标题、来源、时间、主要操作；
2. 可滚动正文：消息、目标、草稿、交付物、证据；
3. 固定底部操作栏：确认发送、编辑、验收、驳回等；
4. 元信息横向排列为四项或折叠进“详情”区域；
5. 正文阅读宽度保持在约 760~840px，避免长行难以扫读。

Windows 排版指南建议正文使用 14/20，标题使用 20/28 或 28/36，并把长文本控制在 50~60 个字符一行。中文界面可把正文容器控制在约 760~840px，并使用 `max-width` 约束，而不是让文字铺满宽屏。

来源：[Windows typography](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/typography)

### 3.5 间距和控件组合

Windows 的间距是语义化分组，不是随意的 padding。可直接采用下面的基础规则：

| 场景 | 间距 |
|---|---:|
| 按钮之间 | 8px |
| 按钮与浮层之间 | 8px |
| 控件与标题之间 | 8px |
| 控件与标签之间 | 12px |
| 两个内容区域之间 | 12px |
| 表面边缘与内部文字之间 | 16px |

来源：[Content layout and spacing](https://learn.microsoft.com/en-us/windows/apps/design/basics/content-basics)

建议以此建立 4px 基础刻度：

`4 / 8 / 12 / 16 / 24 / 32`

避免当前大量 26px、28px、30px 圆角和 24~38px 不统一 padding。圆角建议：

- 主面板：8px；
- 输入框和按钮：4~8px；
- 浮层菜单：8px；
- 状态标签：4px，或直接使用文本 + 分隔线，不用胶囊。

### 3.6 字体和文字层级

Windows 11 推荐使用 `Segoe UI Variable`，并建议：

- 大多数文本使用 Regular；
- 标题使用 Semibold；
- 最小可读字号为 12px Regular、14px Semibold；
- 默认左对齐；
- UI 文案用句首大写，不使用标题式全大写；
- 用省略号和截断处理窄空间。

来源：[Windows typography](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/typography)

推荐的 CSS 字体栈：

```css
--font-ui: "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
```

中文会自动回退到 Microsoft YaHei UI；不要再把 serif 作为默认 UI 字体。

建议类型层级：

| 用途 | 字号/行高 | 字重 |
|---|---:|---:|
| 辅助信息、时间、计数 | 12/16 | 400 |
| 正文、列表标题 | 14/20 | 400 |
| 重点列表标题、按钮文字 | 14/20 | 600 |
| 详情标题 | 20/28 | 600 |
| 页面级标题（少用） | 28/36 | 600 |

### 3.7 材质、层级和颜色

Windows 的材质规则很清楚：

- **Mica**：不透明、动态的基础层，适合长期存在的应用窗口；
- **Mica Alt**：更强的桌面色调，适合带 tab/title bar 的应用；
- **Acrylic**：适合菜单、浮层、非模态弹层等临时表面；
- 不建议把 Acrylic 用在应用的大面积主背景上，也不建议多层 Acrylic 相邻；
- Acrylic 渲染会增加 GPU 和耗电压力。

来源：[Mica material](https://learn.microsoft.com/en-us/windows/apps/design/style/mica)、[Acrylic material](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)

本项目的落地建议：

- 默认：不透明中性画布 + 一个内容层 + 1px 边框；
- 菜单、账号面板、命令浮层可以使用轻微半透明或高亮背景；
- 不做整页玻璃拟态；
- 不在每个卡片上使用阴影；
- 主色只用于选中、焦点、主要按钮和少量状态强调；
- 状态不能只靠颜色，必须配合文字或图标。

Windows 的层级参考值也说明了“层级越高，阴影和边框越明显”，而不是所有表面都漂浮：

- 窗口/对话框：最高层级；
- 浮层菜单：中间层级；
- 卡片：较低层级；
- 控件：最低可交互层级。

来源：[Layering and elevation](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/layering)

## 4. 动效与微交互

### 4.1 使用 Fluent 的时间尺度

WinUI 标准动效时长为：

| 类型 | 时长 |
|---|---:|
| 快速反馈/淡入淡出 | 83ms |
| 控件状态变化 | 167ms |
| 常规进入/移动 | 250ms |
| 有方向的较大进入 | 333ms |

常用缓动：

- 进入：`cubic-bezier(0, 0, 0, 1)`；
- 退出：`cubic-bezier(1, 0, 1, 1)`；
- 点对点移动：`cubic-bezier(0.55, 0.55, 0, 1)`。

来源：[Timing and easing](https://learn.microsoft.com/en-us/windows/apps/design/motion/timing-and-easing)、[Windows motion overview](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/motion)

### 4.2 本应用应出现的动效

| 场景 | 动效 | 时长 |
|---|---|---:|
| tab 切换 | 下划线短距离滑动 + 背景淡入 | 167ms |
| 队列选中 | 选中背景淡入，左侧指示条出现 | 167ms |
| 详情内容切换 | 旧内容淡出 83ms，新内容淡入 + 4px 上移 | 167ms |
| 浮层菜单 | 淡入 + 2px 上移 | 167ms |
| 操作成功 | 按钮短暂变为成功态，或勾选图标描边一次 | 250~333ms |
| 运行中 | 仅转圈或轻量状态脉冲 | 持续但低干扰 |
| 页面首次进入 | 最多一次 240ms 的 4~8px 淡入 | 一次性 |

不要做：

- 每页 500ms 的颜色渐变；
- 所有卡片同时浮动或放大；
- 导航图标持续旋转、跳动；
- 大面积 scale、3D 翻转、滚动视差；
- 进入、退出同时播放 1 秒以上。

现有 `client/src/lib/motion.ts` 已经读取 `prefers-reduced-motion`，应保留这一行为。把 `checkDraw` 的 700ms 缩短到 250~333ms，把主题/背景颜色过渡从 500~520ms 缩短到 167ms 或直接瞬时切换。

## 5. Tauri 2 自定义标题栏

### 5.1 结论和风险

Tauri 2 可以无边框窗口，但“无边框”不等于“自动获得 Windows 原生标题栏”。

官方 custom titlebar 方案需要：

- `decorations: false`；
- 为拖动、最小化、最大化、关闭声明权限；
- 自己用 HTML/CSS 画标题栏；
- 自己处理拖动、双击最大化、按钮和窗口状态。

来源：[Tauri 2 Window Customization](https://v2.tauri.app/learn/window-customization/)

明确定位：

- Tauri 的 `titleBarStyle` 是 **macOS only**，不能用来解决 Windows 标题栏问题；
- `windowEffects` 需要 `transparent: true`，会增加渲染和兼容性成本；
- Tauri 官方示例覆盖了拖动和三个窗口按钮，但 Windows 的系统菜单、Snap Layout 等系统级行为不能假设会自动保留；
- Windows 标题栏设计指南要求空白区可拖动、双击最大化、右键系统菜单、控件有完整 hover/pressed/inactive 状态。这些都需要验收。

来源：[Tauri config reference](https://v2.tauri.app/reference/config/#windowconfig)、[Tauri Window API](https://v2.tauri.app/reference/javascript/api/namespacewindow/)、[Windows app title bar](https://learn.microsoft.com/en-us/windows/apps/design/basics/titlebar-design)

### 5.2 推荐的实施顺序

**第一阶段（低风险，推荐先做）**

- 保留原生窗口框架；
- 先完成内容层的排版、字体、间距、双栏布局和动效；
- 这样改完通常已经能明显去掉网页感。

**第二阶段（目标形态）**

- 只有通过窗口行为验收后，再把顶部应用栏扩展成自定义标题栏；
- 采用 48px 高度，将品牌、5 个导航、账号、窗口控制合并到同一行；
- 右侧窗口控制按 Windows 标题栏设计，最小化/最大化/关闭保持 32px 高度、贴边、完整状态反馈。

不建议为了“看起来像应用”先删除原生标题栏，再临时补几个网页按钮。

### 5.3 Tauri 官方配置和权限

无边框配置：

```json
{
  "app": {
    "windows": [
      {
        "decorations": false
      }
    ]
  }
}
```

能力文件需要追加窗口权限。`core:window:default` 已包含 `is-maximized` 等读取权限，但不包含下面这些写操作：

```json
{
  "permissions": [
    "core:window:default",
    "core:window:allow-close",
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-start-dragging"
  ]
}
```

来源：[Window Customization permissions](https://v2.tauri.app/learn/window-customization/)、[Core permissions](https://v2.tauri.app/reference/acl/core-permissions/)、[Tauri capabilities](https://v2.tauri.app/security/capabilities/)

### 5.4 拖动区和窗口按钮

官方要求：

- `data-tauri-drag-region` 只对直接挂载它的元素生效；
- 若要子元素也可拖动，需要逐个添加；
- 交互控件必须留在非拖动区，避免按钮无法点击；
- Windows 上触摸/笔拖动可以在拖拽区域使用 `app-region: drag`；
- 双击标题栏需要手动或显式处理最大化/还原。

来源：[Tauri custom titlebar HTML/drag region](https://v2.tauri.app/learn/window-customization/)

概念代码，不作为本次业务代码修改：

```tsx
import { getCurrentWindow } from '@tauri-apps/api/window';

const appWindow = getCurrentWindow();

async function handleTitlebarMouseDown(event: React.MouseEvent<HTMLElement>) {
  if (event.button !== 0) return;
  if (event.detail === 2) {
    await appWindow.toggleMaximize();
  } else {
    await appWindow.startDragging();
  }
}
```

窗口按钮使用：

```tsx
await appWindow.minimize();
await appWindow.toggleMaximize();
await appWindow.close();
```

最大化/还原图标状态可用 `isMaximized()` 和 `onResized()` 更新。`isMaximized` 读取权限已包含在 `core:window:default` 中。

来源：[Tauri Window API](https://v2.tauri.app/reference/javascript/api/namespacewindow/)

建议 CSS 边界：

```css
.titlebar { height: 48px; user-select: none; }
.titlebar-drag { app-region: drag; }
.titlebar button,
.titlebar a,
.titlebar input,
.titlebar [role="button"] { app-region: no-drag; }
```

`app-region` 只用于非交互空白区；不要把整个含导航和按钮的标题栏粗暴声明为拖动区。

### 5.5 Mica / Acrylic 在 Tauri 中的风险

Tauri 配置支持 `mica`、`micaDark`、`micaLight` 等窗口效果，但 `windowEffects` 要求透明窗口。

- 如果采用 Mica：仅 Windows 11，建议只作为基础层，并为 Windows 10、关闭透明效果、省电模式和旧版本准备不透明回退；
- Acrylic 在 Tauri schema 中明确注明在 Windows 调整/拖动窗口时可能出现性能问题；
- 主窗口建议使用不透明背景，不要为了“高级感”把整个应用铺成 Acrylic。

来源：[Tauri windowEffects config](https://v2.tauri.app/reference/config/#windowconfig)、[Mica](https://learn.microsoft.com/en-us/windows/apps/design/style/mica)、[Acrylic](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)

## 6. 免费图标库对比

### 6.1 当前项目现状

项目已经安装并使用：

- `lucide-react@1.81.0`
- `animejs@4.5.0`

这意味着图标和基础动画都不需要从零选型。新增第二套图标库会让图标线宽、圆角、视觉重量不一致，还会增加构建和维护成本。

### 6.2 对比表

版本和状态以 2026-11-27 的 npm registry / GitHub 为准。

| 图标库 | 当前版本 | License | 视觉/覆盖 | 维护状态 | 成本与风险 | 建议 |
|---|---:|---|---|---|---|---|
| **Lucide** | 1.81.0 | ISC | 2000+ SVG，统一 2px 线性风格 | npm 2026-11-26 更新，GitHub 同日活跃 | 无运行时依赖；支持 React 16~19；tree-shakable；包体积 36.4MB（安装体积，不是最终 bundle） | **作为唯一主图标库** |
| **Iconoir** | 7.12.2 | MIT | 1,383 个图标、1,671 个 SVG 变体，线性和 solid 风格 | npm 2026-11-04 更新，GitHub 2026-11-21 活跃 | 6.4MB；React 18/19 | 可替代 Lucide，但没必要同时引入 |
| **Phosphor** | 2.1.10 | MIT | 多字重（thin/light/regular/bold/fill/duotone），9000+ 模块 | npm 2025-05-22；仓库 2026-01-06 仍有提交 | 33.0MB，开发时可能出现大量模块编译；tree-shakable | 仅在需要填充/多字重状态时考虑 |
| **Hugeicons** | `@hugeicons/react@1.1.10` + `core-free-icons@4.4.0` | MIT | 6000+ 免费图标 | 仓库 2026-11-16 活跃 | 核心图标包 80.6MB；`hugeicons-react` 已归档并标记 deprecated | 若使用必须使用新包名，不建议本项目迁移 |
| **Font Awesome Free** | React wrapper 3.5.0；icons 7.3.1 | icons CC BY 4.0；代码 MIT | solid/regular 风格，品牌图标丰富 | 官方仓库 2026-07-15 更新 | 需要保留 CC BY 归属；实心风格与 Fluent/线性 UI 不完全一致 | 不选；只有品牌图标刚需时局部使用 |
| **Fluent UI System Icons** | 2.0.347 | MIT | Microsoft 官方，Regular/Filled，Windows 亲和度最高 | npm 2026-11-18 更新，仓库 2026-11-24 活跃 | `@fluentui/react-icons` 安装体积约 181.2MB，依赖 `tslib` 和 `@griffel/react` | 仅当“严格 Windows 原生”优先级高于成本时选用 |

来源与许可证：

- Lucide：[npm registry](https://registry.npmjs.org/lucide-react/latest)、[GitHub](https://github.com/lucide-icons/lucide)、[ISC License](https://github.com/lucide-icons/lucide/blob/main/LICENSE)
- Iconoir：[npm registry](https://registry.npmjs.org/iconoir-react/latest)、[GitHub](https://github.com/iconoir-icons/iconoir)、[MIT License](https://github.com/iconoir-icons/iconoir/blob/main/LICENSE)
- Phosphor：[npm registry](https://registry.npmjs.org/@phosphor-icons%2Freact/latest)、[GitHub](https://github.com/phosphor-icons/react)、[MIT License](https://github.com/phosphor-icons/react/blob/master/LICENSE)
- Hugeicons：[npm registry](https://registry.npmjs.org/@hugeicons%2Freact/latest)、[当前仓库](https://github.com/hugeicons/hugeicons)、[旧包已归档](https://github.com/hugeicons/hugeicons-react)
- Font Awesome：[npm registry](https://registry.npmjs.org/@fortawesome%2Freact-fontawesome/latest)、[官方免费许可](https://fontawesome.com/license/free)
- Fluent UI System Icons：[npm registry](https://registry.npmjs.org/@fluentui%2Freact-icons/latest)、[GitHub](https://github.com/microsoft/fluentui-system-icons)、[MIT License](https://github.com/microsoft/fluentui-system-icons/blob/main/LICENSE)

### 6.3 本项目的图标使用规则

- 全局只使用一个图标家族：继续用 Lucide。
- 顶部导航使用 16px 图标 + 文字；图标不单独承担语义。
- 列表状态使用 16px 图标；详情标题和空状态可用 20~24px。
- 16px 图标使用 `strokeWidth=1.75`，20~24px 使用 `strokeWidth=2`，不要在同一区域混用不同线宽。
- 所有图标按钮都要有 `aria-label`；装饰图标加 `aria-hidden="true"`。
- 选中态不能只改颜色，必须有背景、指示条或文字状态配合。
- 不用 emoji 替代操作图标。

## 7. 动效图标与 React 微交互方案

### 7.1 方案对比

| 方案 | 当前版本 | License | 维护状态 | 依赖/成本 | 适用性 |
|---|---:|---|---|---|---|
| **现有 `animejs`** | 4.5.0 | MIT | npm 2026-11-02 更新 | 已安装，无新增依赖 | **首选**：页面进入、选中、确认、Toast、图标描边 |
| **CSS transitions/animations** | 浏览器原生 | 无额外许可 | 无依赖 | 零新增依赖 | **首选**：hover、press、下划线、淡入淡出、状态脉冲 |
| `@animateicons/react` | 0.13.0 | MIT | 仓库 2026-11-21 活跃 | 7.6MB 包；按图标导入；单图标约 28.5KB，Motion 已打包；peer React 18/19；仍是 0.x | 可选：确实需要 3~5 个状态动效图标时 |
| `lucide-animated` 社区站 | 以站点/GitHub 为准 | MIT | `pqoqubbw/icons` 仓库 2026-11-15 活跃 | 使用 shadcn registry 或复制源码；Motion + Lucide | 可选：少量特定图标，不用它替换整个图标系统 |
| npm `lucide-animated` | 1.0.5 | MIT | npm 2026-06-27；单维护者；无 repository 字段 | peer `motion>=11` + React>=18；8.0MB 安装体积 | **不采用**：无法从 npm 元数据确认与社区站点同源，供应链和维护风险不划算 |
| `motion` | 14.14.0 | MIT | npm 2026-11-13；仓库 2026-11-26 活跃 | 依赖 `framer-motion` 和 `tslib`；tree-shakable；会与现有 animejs 形成两套动画系统 | 仅在需要 React presence/layout/gesture 动画时考虑 |

来源：

- AnimateIcons：[npm registry](https://registry.npmjs.org/@animateicons%2Freact/latest)、[GitHub](https://github.com/Avijit07x/animateicons)、[MIT License](https://github.com/Avijit07x/animateicons/blob/main/LICENSE)、[官网](https://animateicons.in/)
- Lucide Animated：[社区站点](https://lucide-animated.com/)、[社区仓库](https://github.com/pqoqubbw/icons)、[MIT License](https://github.com/pqoqubbw/icons/blob/main/LICENSE)、[npm registry](https://registry.npmjs.org/lucide-animated/latest)
- Motion：[npm registry](https://registry.npmjs.org/motion/latest)、[GitHub](https://github.com/motiondivision/motion)、[React quick start](https://motion.dev/docs/react-quick-start)
- Anime.js：[npm registry](https://registry.npmjs.org/animejs/latest)

### 7.2 推荐组合

**当前刷新周期不新增动画包。**

- 使用 Lucide 静态图标；
- 使用 CSS 处理 hover/press/选中/下划线；
- 使用现有 `animejs` 处理少量页面进入、抽屉、Toast、勾选描边；
- 保留 `prefers-reduced-motion`；
- 只有当任务运行、刷新、发送成功等关键状态确实需要“图标本身动起来”时，才局部引入 `@animateicons/react`。

不要：

- 把所有导航图标做成 hover 动画；
- 让图标无限循环抖动；
- 用动画图标替代清晰的文字和状态；
- 为 1~2 个动画图标引入整个动画生态。

### 7.3 动效图标的应用位置

适合：

- “运行中”任务的进度/刷新；
- 连接恢复或同步；
- 消息发送成功、确认完成；
- 失败/重试。

不适合：

- 主导航；
- 每一行任务；
- 每个按钮；
- 装饰性空状态插画。

## 8. 建议的目标界面

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 48px  品牌      任务  记忆  智能体  审计  工具       暂停  账号  ─ □ × │
├──────────────────────────────────────────────────────────────────────┤
│ 44px  全部 12  待确认 5  执行中 2  待验收 1   搜索      + 新建任务     │
├───────────────────────────────┬──────────────────────────────────────┤
│ 队列 288~320px                 │ 详情：占满剩余空间                    │
│                               │                                      │
│ ● 待确认  客户反馈整理         │ 待确认 · 张三 · 09:42                │
│   张三 · 09:42                │ 客户反馈整理                          │
│ ─────────────────────────     │                                      │
│ ● 执行中  周报草稿             │ 目标 / 消息 / 草稿 / 交付物           │
│   李四 · 09:18                │                                      │
│ ─────────────────────────     │                                      │
│ ✓ 已完成  会议纪要             │                                      │
│   王五 · 昨天                 │                                      │
│                               │                                      │
│                               │ [编辑草稿]        [确认发送]          │
├──────────────────────────────────────────────────────────────────────┤
│ 28px  DWS 已连接 · 模型已配置 · 今日处理 8 条                         │
└──────────────────────────────────────────────────────────────────────┘
```

### 8.1 视觉规则

- 背景：中性浅色/深色画布，不使用大面积渐变；
- 面板：白色或中性表面，1px 边框；
- 队列：单块表面，行之间用分隔线；
- 详情：单块表面，用标题和留白分组，不用嵌套卡片；
- 主操作：一个实心主按钮，其他操作弱化；
- 状态：小图标 + 文字，必要时加颜色，不只依赖颜色；
- 无意义说明文字删除，保留字段标签和必要的空状态提示。

### 8.2 布局验收标准

- 1440×900 下，任务页至少显示 10 条队列项；
- 960px 最小窗口下，队列和详情仍并排；
- 不需要滚动整个页面就能看到详情标题、主要内容和主操作；
- 队列和详情分别滚动，页面外层不滚动；
- 1440px 下详情区宽度不少于 900px；
- 所有主要按钮可用键盘聚焦，焦点环清晰；
- 首屏不出现“说明这个页面是什么”的大段解释；
- 减少动画时仍能完成所有操作；
- 浅色、深色、高对比度下均可读；
- 状态、风险、错误不只依赖颜色表达。

## 9. 实施优先级

### P0：不改 Tauri 窗口结构，先去掉网页感

1. 替换 serif 字体栈，使用 Segoe UI Variable + Microsoft YaHei UI；
2. 删除纸张噪点、径向渐变 wash、整页玻璃背景；
3. 把顶部导航缩为 5 项，改为图标 + 2~3 字标签 + 下划线选中态；
4. 删除页面级 eyebrow 和重复大标题；
5. 任务页改为固定双栏，队列 288~320px，详情自适应；
6. 队列去掉行卡片和多余徽章，改为 56~64px 高密度行；
7. 详情改为单面板 + 分隔线，底部固定操作栏；
8. 把 500ms 级过渡统一到 83/167/250ms。

### P1：应用级打磨

1. 增加选中/详情切换/成功反馈的明确微交互；
2. 在底部状态栏收纳 DWS、模型、同步等低频状态；
3. 视需要加入命令面板或更简洁的筛选；
4. 如果接受窗口行为验收成本，再做自定义标题栏。

### P2：可选的系统材质

1. Windows 11 Mica 基础层；
2. 不透明 fallback；
3. 透明关闭/省电/高对比度降级；
4. 不把 Acrylic 用在主表面。

## 10. 风险清单

| 风险 | 影响 | 规避 |
|---|---|---|
| 直接使用 `decorations:false` | 丢失原生窗口行为和预期 | 先完成标题栏交互验收，否则保留原生框架 |
| 自定义窗口按钮不完整 | 用户找不到窗口操作或状态反馈 | 使用 32px 高度、贴边、hover/pressed/inactive 状态 |
| 依赖 `titleBarStyle` 改 Windows | 配置无效或误判 | 记住它是 macOS only |
| `windowEffects` + transparent | 兼容性、对比度、渲染问题 | 只在 Windows 11 可选启用，准备不透明回退 |
| Acrylic 大面积使用 | GPU 占用、拖动卡顿 | 只用于临时浮层，主窗口不铺 |
| 多套图标/动画库 | 视觉不一致、包体和构建成本增加 | 保持 Lucide + animejs/CSS |
| 动画过度 | 干扰高频任务处理 | 只动状态和层级，不动装饰 |
| 字体回退不完整 | 中文显示字体不一致 | CSS 同时声明 Microsoft YaHei UI |
| 把说明文字当 UI | 占用一屏空间 | 采用标签、值、图标和按需 tooltip |

## 11. 来源索引

### Microsoft Windows / Fluent

- [Windows design guidance](https://learn.microsoft.com/en-us/windows/apps/design/)
- [App silhouettes](https://learn.microsoft.com/en-us/windows/apps/design/basics/app-silhouette)
- [Windows app title bar](https://learn.microsoft.com/en-us/windows/apps/design/basics/titlebar-design)
- [Navigation basics](https://learn.microsoft.com/en-us/windows/apps/design/basics/navigation-basics)
- [NavigationView](https://learn.microsoft.com/en-us/windows/apps/design/controls/navigationview)
- [List/details pattern](https://learn.microsoft.com/en-us/windows/apps/design/controls/list-details)
- [Content layout and spacing](https://learn.microsoft.com/en-us/windows/apps/design/basics/content-basics)
- [Windows typography](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/typography)
- [Layering and elevation](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/layering)
- [Mica material](https://learn.microsoft.com/en-us/windows/apps/design/style/mica)
- [Acrylic material](https://learn.microsoft.com/en-us/windows/apps/design/style/acrylic)
- [Windows motion overview](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/motion)
- [Timing and easing](https://learn.microsoft.com/en-us/windows/apps/design/motion/timing-and-easing)
- [Content transition animations](https://learn.microsoft.com/en-us/windows/apps/design/motion/content-transition-animations)
- [Accessibility checklist](https://learn.microsoft.com/en-us/windows/apps/design/accessibility/accessibility-checklist)
- [Fluent 2 design tokens](https://fluent2.microsoft.design/design-tokens)

### Tauri 2

- [Window customization](https://v2.tauri.app/learn/window-customization/)
- [Configuration reference](https://v2.tauri.app/reference/config/#windowconfig)
- [Window JavaScript API](https://v2.tauri.app/reference/javascript/api/namespacewindow/)
- [Capabilities](https://v2.tauri.app/security/capabilities/)
- [Core permissions](https://v2.tauri.app/reference/acl/core-permissions/)
- [npm @tauri-apps/api](https://registry.npmjs.org/@tauri-apps%2Fapi/latest)
- [npm @tauri-apps/cli](https://registry.npmjs.org/@tauri-apps%2Fcli/latest)

### 图标和动效

- [Lucide docs](https://lucide.dev/guide/packages/lucide-react)
- [Lucide license](https://github.com/lucide-icons/lucide/blob/main/LICENSE)
- [Iconoir](https://iconoir.com/)
- [Phosphor](https://phosphoricons.com/)
- [Hugeicons](https://hugeicons.com/)
- [Font Awesome Free license](https://fontawesome.com/license/free)
- [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons)
- [AnimateIcons](https://animateicons.in/)
- [Lucide Animated community site](https://lucide-animated.com/)
- [Motion React docs](https://motion.dev/docs/react-quick-start)
- [Anime.js](https://animejs.com/)

## 12. 最终建议摘要

如果只做一轮 UI 刷新，优先做以下事情：

1. **删掉网页装饰**：serif、纸纹、大面积渐变、玻璃卡片、过长过渡。
2. **收顶栏**：5 个 2~3 字导航，图标辅助，下划线选中。
3. **重新排任务页**：队列 288~320px；详情占满剩余空间；队列高密度；详情单面板；操作固定在底部。
4. **材质从简**：不透明中性层 + 1px 边框；Mica 可选；Acrylic 不用在主窗口。
5. **复用现有技术**：Lucide + animejs/CSS；不新增图标库或动画库。

这套方案不依赖营销式视觉，也不需要大规模引入组件库，适合当前以任务队列和消息确认为核心的生产力应用。

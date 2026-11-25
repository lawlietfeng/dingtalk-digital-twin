# 客户端动效方案

## 技术前提

- 客户端：Tauri + React
- 动效库：anime.js 4.5.x
- 简单 hover、focus、颜色变化用 CSS
- 页面编排、列表 stagger、SVG 绘制、时间线用 anime.js
- 不自己实现动画引擎或 requestAnimationFrame 调度器
- 不使用底部签名

## 统一原则

- 动效时长：500ms～700ms
- 缓动：ease-out / ease-in-out
- 不使用 bounce、elastic、闪烁、持续缩放
- hover 不做 scale 或 translate，只做阴影和纸面色彩变化
- 只对 opacity、transform、颜色、描边、进度做动画
- 不持续动画 blur、feTurbulence、复杂 SVG 滤镜
- 支持 prefers-reduced-motion
- 动效只帮助理解状态，不抢内容注意力

## 基础动效原语

- washReveal：水彩淡入，透明度 + 轻微纸面遮罩
- fadeStagger：列表和卡片依次淡入
- drawStroke：关系图和折线图描边绘制
- countUp：数字统计增长
- progressFill：进度条和环形进度
- expandCollapse：详情和面板展开
- diffWash：文档/表格差异的背景晕染
- statusPulse：仅异常和待确认状态使用
- checkDraw：成功状态的对勾描边
- panelFade：弹窗、抽屉、确认面板淡入

## 模块与效果

| 模块 | 主要效果 | 具体用法 |
|---|---|---|
| 启动与引导 | washReveal + fadeStagger | 步骤内容淡入，进度线绘制，表单分组依次出现 |
| 状态首页 | fadeStagger + countUp + progressFill | 状态卡片依次出现，统计数字增长，任务和资源进度填充 |
| 服务状态 | statusPulse + checkDraw | 正常状态静态；断线、权限异常时缓慢脉冲；恢复后对勾绘制 |
| 任务与确认 | fadeStagger + expandCollapse + progressFill | 待确认队列渐入，任务详情展开，执行进度填充 |
| 任务状态变化 | diffWash + checkDraw | 状态标签颜色过渡，完成时对勾绘制，失败时柔和警示淡入 |
| 记忆与关系 | drawStroke + fadeStagger + diffWash | 图谱节点淡入、关系线绘制、记忆差异背景晕染 |
| 记忆收件箱 | fadeStagger + expandCollapse | 候选记忆逐条出现，证据和影响范围展开 |
| Agent 与权限 | fadeStagger + statusPulse + panelFade | Agent 卡片渐入，连接测试状态变化，权限弹窗淡入 |
| 完全访问授权 | panelFade + statusPulse | 高风险面板淡入，确认前警示缓慢脉冲一次 |
| 文档与表格 | diffWash + progressFill | 版本差异晕染，上传/写入进度填充 |
| 审计日志 | fadeStagger + expandCollapse | 日志列表渐入，详情展开，不逐条动画 |
| 备份与恢复 | progressFill + checkDraw | 备份进度、恢复进度、完成对勾 |
| 图表 | drawStroke + countUp | 折线绘制、柱状增长、数字增长 |
| 弹窗/抽屉 | panelFade | 淡入 + 轻微纸面透明变化，不做弹跳 |
| Toast | washReveal | 淡入淡出，短时停留，不堆叠过多 |
| 空状态 | washReveal | 插画和说明淡入，不循环动画 |
| 加载状态 | progressFill + statusPulse | 水彩墨迹进度，不使用旋转齿轮 |
| 错误状态 | panelFade + statusPulse | 柔和警示色晕染，不使用抖动或强闪烁 |

## anime.js 使用边界

优先使用 anime.js 自带能力：

- animate
- createTimeline
- stagger
- svg.createDrawable
- utils

不自行实现：

- 时间线调度器
- 缓动函数库
- 列表 stagger 计算
- SVG 描边动画
- 动画暂停/恢复机制

## 验收标准

- 页面切换不突兀
- 列表不一次性全部闪现
- 关系图有绘制感但不持续运动
- 高风险提示明显但不过度惊吓
- 低性能电脑上不卡顿
- 开启减少动态效果后功能不受影响

# 主题 JSON 契约 v1

> 视觉约束提示：当前实际 UI 以 [前端界面约束](08-frontend-ui-constraints.md) 为准。本文旧示例中的 serif、纹理和大圆角仅用于说明主题字段，不得直接作为当前界面样式。

状态：目标契约
最后核对：2026-11-30

当前客户端只有固定浅色 / 深色主题；主题 JSON、导入导出和 AI 主题工作室尚未实现。

## 1. 目标

主题主题化客户端视觉，不改变布局和组件结构。

支持：

- 浅色和深色
- 颜色
- 字体
- 圆角
- 阴影
- 纹理
- 动效

不支持：

- 任意 CSS
- 任意 JavaScript
- 外部图片
- 远程字体
- 布局覆盖
- 组件结构覆盖

## 2. 顶层结构

~~~json
{
  "schemaVersion": 1,
  "name": "green-blue-calm",
  "displayName": "绿蓝克制",
  "author": "lawliet",
  "modes": {
    "light": {},
    "dark": {}
  },
  "createdAt": "2026-11-25T21:30:00+08:00"
}
~~~

## 3. 模式 Token

~~~json
{
  "color": {
    "paper": "#f4f9f7",
    "paperSecondary": "#e9f2ee",
    "ink": "#24363a",
    "inkSoft": "#50666b",
    "muted": "#7f9598",
    "accentBlue": "#5f9cbc",
    "accentBlueDeep": "#3f7898",
    "accentGreen": "#72ae8c",
    "accentGreenDeep": "#4f8468",
    "surfaceCard": "rgba(249,253,252,0.64)",
    "surfaceSoft": "rgba(244,250,248,0.62)",
    "border": "rgba(36,54,58,0.12)"
  },
  "typography": {
    "titleFont": "ui-serif",
    "bodyFont": "ui-serif",
    "dataFont": "ui-sans-serif",
    "scale": 1.0
  },
  "shape": {
    "radiusSmall": 12,
    "radiusMedium": 20,
    "radiusLarge": 26,
    "borderWidth": 1
  },
  "shadow": {
    "soft": "0 8px 24px rgba(43,76,86,0.07)",
    "normal": "0 16px 44px rgba(43,76,86,0.09)"
  },
  "texture": {
    "grain": 0.16,
    "watercolor": 0.2
  },
  "motion": {
    "durationFast": 320,
    "durationNormal": 600,
    "durationSlow": 700,
    "easing": "ease-out",
    "reducedMotion": "system"
  }
}
~~~

## 4. 校验

必须检查：

- schemaVersion
- 颜色格式
- 文本对比度
- 浅色和深色完整
- 字体回退
- 圆角和阴影范围
- 动效时长
- 禁止外部资源
- 禁止 CSS/JS 字符串

失败时不允许应用。

## 5. AI 主题 Agent

职责：

- 理解用户描述
- 选择基础预设
- 生成主题 JSON
- 根据反馈修改 JSON

不允许：

- DWS 权限
- 宿主权限
- 读取聊天
- 修改布局
- 写任意代码

## 6. 预设

v0.1 内置：

- 清透绿蓝
- 深海蓝绿
- 冷纸中性
- 高对比办公
- 低饱和护眼

AI 从预设开始，再做定向修改。

## 7. 应用流程

~~~text
生成 JSON
-> schema 校验
-> 对比度检查
-> 预览
-> 用户确认
-> 保存
-> 应用
~~~

支持：

- 导入
- 导出
- 复制
- 重命名
- 恢复默认
- 版本记录
- 一键回滚

## 8. 验收

通过条件：

- 六个客户端页面显示正常
- 浅色和深色都完整
- 文本可读
- 动效符合规范
- 不出现外部资源
- 不破坏高风险管理界面
- 用户确认后应用

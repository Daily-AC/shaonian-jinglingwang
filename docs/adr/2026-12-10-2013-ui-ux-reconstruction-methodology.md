---
category: ui-ux-methodology
last-reviewed: 2026-12-10
---

# ADR-003：2013 原版 UI/UX 还原采用双轨生产边界

## 决定
全可达路径重构统一采用双轨架构，逐步淘汰全部 `*-ghibli.css`：
- **Track A（全屏插画/主题底图）**：分层提取 + 8 位 SHA-256 内容哈希文件名 + 真实 DOM 渲染 `≤14px` 小字 + 实时 Canvas 光效。
- **Track B（HUD / 战斗 / 系统弹窗）**：作用域隔离的 2013 Flash 四材质样式（`src/styles/f2013-*.css`：皇家深绛红木、暖金羊皮纸、亮青蓝钢板、主题手绘框）。

## 毙掉的方案
- **保留 `*-ghibli.css` 渐进微调**：奶油水彩视觉语言与 2013 官方 Flash 体系冲突，无法消除页面间风格撕裂。
- **全界面一刀切用静态 PSD 切图**：31 个系统弹窗逐张出图难以维护，且 `≤14px` 小字经 AI 放大后必然畸变。
- **同会话写代码者顺手自审截图**：缺乏独立视角，容易漏掉缓存错配、按钮遮挡和 `:hover` 级联死锁。

## 不可逆红线
- 服务端 `/assets/*` 携带 `immutable` 强缓存（契约不可削弱），Track A 导出资产必须带内容哈希。
- 交互形变外层容器禁止挂载 `@keyframes` 动画（防死锁 `:hover`/`:active` `transform`）；舞台内禁用 `backdrop-filter`、`transition: all` 与原生 UI emoji。
- 每波合并前必须由独立上下文执行 `ui-ux-reviewer` 截图审查（一票否决）。

## 机检守卫与细节去处
- 样式碰撞与新号 HUD 门禁：`scripts/verify-css-collisions.mjs`、`scripts/verify-ftue-bbox.mjs`、`proof net --all`。
- 执行手册、Wave 0–6 分波表与 PIT 踩坑账本：`agents/skills/ui-reconstruct-2013/`。

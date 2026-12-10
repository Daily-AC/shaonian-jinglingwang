---
name: ui-reconstruct-2013
description: 执行《少年精灵王》按用户可达路径 1:1 还原 2013–2014 原版 UI/UX 的六阶段方法论：考古取证 → 选轨定靶（PSD 分层或四材质真源库）→ 内容哈希提取与三底色质检 → 像素锁位与统一手感 → 门 A 机检与独立 ui-ux-reviewer 门 B 审查 → 复盘回写 ADR-003 踩坑账本。
---

# ui-reconstruct-2013 — 原版 UI/UX 逐波还原手册

规范真源与全量可达路径波次表见 `docs/adr/2026-12-10-2013-ui-ux-reconstruction-methodology.md`（ADR-003）；原版像素规范见 `research/bible/05_original_ui_visual_spec.md`。

## 适用场景

- 按 Wave 1 → Wave 6 顺序重构任意用户可达界面（登录/选服/领主宠、大世界 HUD、世界地图、战斗与结算、精灵背包/商店/图鉴、玩法大厅、社交与反馈箱）。
- 淘汰残留的 `*-ghibli.css` 或早期浑浊暗褐弹窗，回归 2013–2014 官方 Flash 四材质体系。
- 本波结束后沉淀新的工程/视觉踩坑，持续迭代游戏开发方法论。

## 强制六阶段执行顺序（不可跳步）

### Stage 0 · 考古取证（Evidence Lock）
1. 在 `docs/adr/2026-12-10-2013-ui-ux-reconstruction-methodology.md` 第三节定位当前波次的官方参考图路径（`research/archive/ui_refs_2014/`、`ui_panels/`、`onboarding_ui/`、`refs/ui/`、`ego_v2/`、`frames/`）。
2. 用读图工具实看官方原图 + 截取当前线上/本地实现基线图，列出逐项像素差异；若原版某状态无存世画面，明确标 `[UNVERIFIED]` 并仅由已验证的同族组件拼装。

### Stage 1 · 分轨定靶（配合 `create-game-assets`）
- **Track A（全屏插画/主题底图）**：锁清视角、比例与光影，拆离静态假光效与铭牌/泡泡层级；小字（`≤14px`）一律留空交由 DOM 渲染。
- **Track B（HUD / 战斗 / 系统弹窗）**：严格归入 2013 四材质家族之一：
  1. **皇家深绛红木切角框**（`#310D03→#743100`、左上/右下 `30°` 切角、`1.5px` 银白外边 `#D8DCD9`、`18%` 顶玻璃光带、渐隐金线属性行）；
  2. **暖金羊皮纸 / 奶油黄槽**（`#E6B654` / `3×4` 道具格 `#F6D484`）；
  3. **亮青蓝科技钢板**（`#0C4F84→#006AB7` + 六角蜂窝纹）；
  4. **主题卡通手绘框**（破框双层描边艺术字标题）。

### Stage 2 · 确定性提取与三底色质检（Track A 必做）
1. 通过 `scripts/extract-*.py` 自动化裁剪与生成 TS 坐标清单，所有导出文件名必须带 **8 位 SHA-256 内容哈希**（如 `name.<sha8>.png`），清理旧文件，杜绝服务端 `immutable` 缓存错配（PIT-01）。
2. 对每个新增 RGBA 切图执行两项硬检：
   - 跑 `python3 ~/.agents/skills/create-game-assets/scripts/asset_report.py <files> --require-alpha --json` 确认 `ok: true`、`problems: []`。
   - 生成 **洋红 `#FF00FF` / 纯白 / 深底三底色联系表**并用读图工具实看，确认零透明撕裂缝、零暗边杂块（PIT-04）。

### Stage 3 · 编码实现与统一手感（配合 `game-ui-ux` + `game-feel`）
1. 在树外 worktree（`scripts/loop/wt.sh new feat/<wave-slug> main`）开发，严禁动 `main` 与 `.acceptance/layers.json` 的 `protect` 文件。
2. 样式独立命名空间（过 `node scripts/verify-css-collisions.mjs`），0 `backdrop-filter`，0 `transition: all`，0 原生 UI emoji，0 开发者术语。
3. **CSS 级联防死锁（PIT-03）**：外层处理 `:hover`/`:active`/`.is-active` 的节点禁止绑定 `@keyframes` 动画（含 `forwards`/`both` 与 `paused`）；把进场与待机呼吸放进内层子节点。
4. **统一节奏与手感**：待机呼吸对齐 `4.4s–4.8s`（铭牌稳固不动、装饰/气泡轻浮）；交互与战斗按 `game-feel` 三档反馈分层配置；全量兼容 `prefers-reduced-motion` 与 `[data-snjlw-quality='smooth']`。
5. **交互闭环（`game-ui-ux`）**：弹窗焦点陷阱、Esc/遮罩/关闭叉号退路一致、展开浮层与主按钮零遮挡。

### Stage 4 · 双守护门验收（配合 `visual-acceptance` + `ui-ux-reviewer`）
1. **门 A（确定性检查 + 无头 DPR=2 CDP 标量）**：
   - `npm run typecheck && npm run lint && node scripts/verify-css-collisions.mjs && npm run build`
   - L1–L4 测试全绿（`test:unit` / `test:contract` / `test:golden` / `test:pbt` / `test:dst`）+ `node scripts/verify-ftue-bbox.mjs`
   - 启动隔离临时 SQLite 预览服务，跑无头 Chrome (`--headless=new --mute-audio`) DPR=2 CDP 脚本验证：全部图片加载且带内容哈希、`aspectDelta < 0.12`、DOM 文字零溢出、展开气泡/弹窗与相邻主控件包围盒交集为 `0`、`elementFromPoint` 命中、`:hover`/`:active` 的 `getComputedStyle(el).transform` 真实变化、FPS 与帧间动态差分、`0 console/page errors`，并**实看截图**。
2. **门 B（独立 `ui-ux-reviewer` 审查）**：
   - 派发未参与编码的独立子 agent 执行 `agents/skills/ui-ux-reviewer/SKILL.md`，落盘 `.shots/loop_reports/ui-review-<short-sha>.json`。
   - 收到 `VETO` 立即修复并在同一 reviewer 会话复审直至 `PASS`。

### Stage 5 · 复盘沉淀与合入
1. 把本波新遇到的真实工程/视觉坑浓缩成 1 条 `PIT-xx` 追加进 `docs/adr/2026-12-10-2013-ui-ux-reconstruction-methodology.md` 第五节，并把对应断言补进 CDP 验证脚本。
2. 确认门 A + 门 B 全绿后，rebase `main` 并快进合入本地 `main`、清理临时 worktree 与分支；**绝不**未经用户明确拍板就执行线上部署或向真实 QQ 群发公告。

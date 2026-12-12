---
name: inner-loop
description: 执行《少年精灵王》自动化内循环：增量采集三源反馈 → 批判性评审 → 树外 worktree 并行修复 → 5 层安全网与独立 UI/UX 审查 → 产出待拍板发布预览（阶段一半自动，绝不擅自上线或发群）。
---

# inner-loop — 内循环编排手册

分诊标准见 `agents/skills/triage-collector/SKILL.md`，发布限制见 `agents/skills/release-publisher/SKILL.md`。

## 执行步骤

1. **采集与评审（`triage-collector`）**
   - 运行 `node scripts/loop/collect-inbox.mjs --pull-images`（先不加 `--commit-cursor`）。
   - 若三源均无新增有效条目，直接结束本轮并简报“无新反馈”，**不**打扰用户。
   - 有新条目时，按分诊手册的五档量表逐条评审，将报告落盘到 `.shots/loop_reports/<YYYYMMDD-HHMM>.md`，确认无误后再用 `--commit-cursor` 推进游标。

2. **分流处理**
   - `ESCALATE`：整理成不超过 3 行的背景 + 利弊 + 推荐选项，留到本轮末尾一次性询问用户。
   - `REJECT` / `DEFER`：写入本轮评审报告并附简明依据，不动代码。
   - `ACCEPT-AUTO` / `ACCEPT-BATCH`：拆成互不重叠的最小工作项。

3. **树外 worktree 并行修复**
   - 每个独立工作项通过 `scripts/loop/wt.sh new fix/<slug>` 开树外 worktree。
   - 若同时修复多项，派发独立子 agent 并行处理，确保修改文件尽量不重叠。
   - 严禁修改 `.acceptance/layers.json` 中的 `protect` 文件，严禁直接改主工作区。
   - 单个工作项完成后在对应 worktree 内运行 `npm run build` 与 `proof net --all`。

4. **双守护门验收**
   - **门 A（机检）**：合入或预演分支上 `npm run build` + `proof net --all` 全绿；涉及界面/布局/入口改动时必跑 `node scripts/verify-ftue-bbox.mjs`。
   - **门 B（独立 UI/UX 审查）**：**必须**新开独立上下文子 agent 执行 `ui-ux-reviewer`（禁止作者自审）。若收到 `VETO`，打回修复并重截重审，直至 `PASS`。

5. **准备发布草案并停在拍板门前（阶段一硬约束）**
   - 仅当所有 `ACCEPT-*` 项通过门 A + 门 B 时，更新 `releases/changelog.json` 新增一条玩家向版本记录。
   - 运行 `./scripts/loop/announce-release.sh`（默认 `--dry-run`）生成群公告预览。
   - **停止并向用户汇报**：
     - 本轮 `ACCEPT` / `REJECT` / `DEFER` 摘要（附依据）
     - 门 A 计数与门 B 截图审查结论
     - 待确认的 `ESCALATE` 决策（如有）
     - `releases/changelog.json` 与 QQ 群公告 `--dry-run` 预览
     - 询问用户是否批准执行 `release-publisher`（上线 + 发群）。
   - 若当前主工作区 `main` 正被其他会话占用（脏树或红灯），保留独立 worktree 分支并明确告知，**禁止**强行覆盖或合并。

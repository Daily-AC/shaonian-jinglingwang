---
category: engineering-paradigm
last-reviewed: 2026-12-07
status: accepted
---

# ADR-001：内外循环自动化开发范式

## 背景
《少年精灵王》复刻版已对外开放试玩，同时存在三个实时输入源（社区 QQ 群、游戏内「意见信箱」及截图附件、客户端 `client_error` 遥测），且曾出现多条 agent 会话同时修改 `main` 导致冲突的风险。需要建立一套低打扰、可机检、防回归、不盲从玩家许愿的自动化迭代机制。

## 决策

### 1. 内外循环分工与放行阶段
- **内循环（Agent 负责）**：定时增量采集 → 批判性评审（Triage）→ 树外 worktree 并行修复 → 5 层安全网机检 → 独立上下文 UI/UX 截图审查 → 撰写玩家版更新日志草案与发布预览卡片。
- **外循环（项目负责人负责）**：重大产品/架构决策拍板、阶段一的最终上线与发群放行。
- **当前放行模式（阶段一：半自动）**：内循环自动跑到「全部门禁全绿 + 预览卡片就绪」后**停止等待人工拍板**；严禁自动执行真实上线或向 QQ 群发送消息。
- **升阶条件（阶段二：P0/P1 全自动，需负责人显式确认后启用）**：连续多轮半自动零线上事故、零群公告误发、零 UI 否决漏网后，方可对确凿 P0/P1 bug 放开自动部署。

### 2. 三源合一增量采集
- 统一入口：`node scripts/loop/collect-inbox.mjs`（只读）。
- 输入源：
  1. 社区 QQ 群（由 `QQ_GROUP_ID` 或 `local/config/loop.json` 配置，经 `scripts/pull-qq-group.sh --json` 通过 OneBot v11 WebSocket 容器只读拉取，凭据仅存于容器环境变量）。
  2. 意见信箱 `feedback_items` 表及截图附件（只读查询生产 SQLite，可选 `--pull-images` 同步截图到 `.shots/player_feedback_imgs/`）。
  3. 遥测 `client_error` 与漏斗概览。
- 高水位游标：保存于未入库的 `.shots/loop-cursor.json`（记录 `lastQqTime` + 滚动 `seenQqMessageIds` 以兼容 NapCat 非单调 `message_id`，以及 `lastFeedbackId`、`lastErrorId`）。默认**只读不推进游标**，仅在评审报告落盘后显式传 `--commit-cursor` 推进，避免中断吞漏反馈。

### 3. 批判性评审量表（Triage Rubric）
每条有效反馈**必须**先对照 `research/spec/`（2013–2014 原版规格）、现有系统与 `.acceptance/notes.md` 5 条铁律独立评估，归入以下五档之一，严禁照单全收：

| 档位 | 判定标准 | 动作 |
| --- | --- | --- |
| `ACCEPT-AUTO` | 确凿 bug、客户端报错、HUD 遮挡、开发者文案污染，修法明确且无设计歧义 | 拆出独立工作项，开树外 worktree 修复 |
| `ACCEPT-BATCH` | 符合原版设定的小体验优化、指引措辞补全、易用性微调 | 合并进同批次发布，避免零碎发版 |
| `DEFER` | 合理但非当前重点（如远期内容扩展、低频打磨） | 记录待办，本轮不动代码 |
| `REJECT` | 与原版核心设定矛盾、破坏平衡/引入数值膨胀、过早优化、重复提交或无法复现的空泛抱怨 | **必须写明拒绝依据**，不立项 |
| `ESCALATE` | 数值经济大改、新增大型玩法（如实时 1v1 PVP）、基础设施迁移、破坏性改库、需改受保护测试契约 | **唯一允许打断外循环负责人的档位**；附利弊与推荐选项 |

### 4. 并行执行与隔离纪律
- 互相独立的工作项分拆到不同树外 worktree：`scripts/loop/wt.sh new <prefix>/<slug>`（落点 `../shaonian-jinglingwang-worktrees/<slug>/`）。
- 同一批改动仅修改各自最小文件集，合并回 `main` 时逐个 `rebase main` → `git merge --ff-only` → 立即清理 worktree。
- 部署通过 `.shots/deploy.lock` 单实例锁串行执行，拒绝并发发布。

### 5. 双守护门（缺一不可）
- **门 A（机器安全网）**：`npm run build` + `proof net --all`（L0–L4 全绿）+ `node scripts/verify-ftue-bbox.mjs`（新号 `step 0~6` HUD 零重叠）。
- **门 B（独立 UI/UX 审查）**：必须在**独立新上下文**运行 `ui-ux-reviewer`（禁止由写代码者自审），打开真实 CDP 截图逐项核验，拥有**一票否决权**。被否决项必须打回修复后重截重审。

### 6. 更新日志单真源与三端同步
- 唯一真源：`releases/changelog.json`（严格面向 10 岁真实玩家措辞，禁开发者术语与 `forbiddenMeta` 禁词）。
- 三端自动同步：
  1. **网页详情页**：`GET /updates`（服务端从 `releases/changelog.json` 零外部依赖渲染，支持 `#vX.Y.Z` 锚点与 gzip/br 压缩）。
  2. **游戏内公告**：`GET /api/changelog` 驱动懒加载弹窗 `UpdatesModal`（入口：首页「本周热点」旁、局内顶栏、设置页底栏、刷新提示条），保持新号 HUD 零重叠。
  3. **QQ 群更新机器人**：`scripts/loop/announce-release.sh` 通过 OneBot v11 通道发送「3~5 条简述 + `<baseUrl>/updates#vX.Y.Z`」。默认 `--dry-run`；真实 `--send` 受三重保护：
     - **版本号去重**（`.shots/announced-releases.json`）
     - **安静时段拦截**（默认 `23:30–08:30` Asia/Shanghai）
     - **发版冷却**（默认两次公告间隔 `>= 60` 分钟）与字数上限（`<= 480` 字），按批次合并发一条，严禁逐 commit 刷屏。

### 7. 巡检节奏与配置覆盖
- 默认定时节奏：白天每 **3 小时**一次（`09:00, 12:00, 15:00, 18:00, 21:00` CST，避开深夜），同时支持随时手动触发。
- 脚本配置解析序：`环境变量` > `local/config/loop.json`（不入库）> `脚本内置默认值`，零配置即可运行。

## 后果与注意
- 仓库目前若尚无 `git remote`，单机故障仍有丢失历史风险；建议后续补建 private 远端并在 `wt.sh` / `preflight-deploy.sh` 启用推送校验。
- 复用社区机器人账号发群公告时需保持温和、克制的公告语气与低频率，避免破坏群聊氛围或触发风控。

## 本文档不写什么
- 具体脚本命令行参数 → 各脚本 `--help` 与 `agents/skills/*/SKILL.md`
- 历史巡检结论与实时未决问题 → `.shots/loop_reports/` 与 GitHub Issues
- 每次版本的玩家更新明细 → `releases/changelog.json`

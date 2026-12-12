---
category: project-map
last-reviewed: 2026-12-13
---

# CLAUDE.md — shaonian-jinglingwang（《少年精灵王》复刻）

## 这是什么
2012–2014 中文 Flash 精灵收集页游《少年精灵王》（趣丸岛物语）的忠实 Web 复刻与联机服务（线上只读地址 `https://snjlw.z10.dev`）。  
**不是**脱离原版自造系统的二创魔改，也**不**面向开发者展示内部调试文案。

## 东西在哪

| 路径 | 一句话说明 |
| --- | --- |
| `src/` | React + Canvas 前端（960×560 固定舞台、引擎、弹窗、样式） |
| `server/` | Node HTTP + WebSocket + `node:sqlite` 服务端与 `/updates` 渲染 |
| `shared/` | 前后端共享协议与校验规则 |
| `releases/changelog.json` | 玩家更新日志**唯一真源**（供 `/updates`、游戏内公告、QQ 群简述共用） |
| `research/spec/` & `research/bible/` | 2013–2014 原版考据规格与文案净屏清单 |
| `tests/` & `.acceptance/` | 5 层安全网（`proof net --all`）与受保护契约 |
| `scripts/` & `scripts/loop/` | 验证、拉取反馈、worktree 与内外循环自动化脚本 |
| `agents/skills/` | 项目级 agent skill 真身（软链到 `.claude/skills/` 与 `.agents/skills/`） |
| `docs/adr/` | 历史决定及其理由，仅在需要追溯时查阅 |
| `local/` | 本机个人配置与上下文（**不入库**，零配置可用） |

## 接到任务先读什么

| 任务类型 | 先读路径 |
| --- | --- |
| 功能开发 / Bug 修复 | `.acceptance/notes.md` → 对应 `research/spec/*.json` → 源码 |
| UI / 布局 / 文案改动 | `.acceptance/notes.md`（5 条铁律）→ `research/bible/09_player_copy_purge_audit.md` |
| 2013 原版 UI/UX 分波还原 | `agents/skills/ui-reconstruct-2013/SKILL.md` |
| V2 阳光热血视觉圣经与母版锚点 | `docs/v2-art-bible.md` + `docs/assets/v2_sunny_style_anchor.png`（生图必喂参考、先样板后代码、独立主美评审） |
| V2 表现层打磨避坑与检查单 | `docs/v2-lessons-and-checklist.md`（开发任意 V2 新页面/交互前必读，不二过） |
| V2 角色/精灵 60fps 骨骼动画 | `docs/rig2d-pipeline.md` → `scripts/rig2d-pack.py` → `src/v2/runtime/rig2d.ts` |
| 反馈巡检 / 自动化内循环 | `agents/skills/inner-loop/SKILL.md` |
| 存档 / 同步 / 服务端权威演进 | `src/engine/slotEntryFlow.ts`。涉及权威归属或迁移时再核对 `docs/adr/2026-12-09-cloud-authoritative-save-architecture.md` |
| 独立 UI/UX 审查 | `agents/skills/ui-ux-reviewer/SKILL.md` |
| 上线与 QQ 群更新公告 | `agents/skills/release-publisher/SKILL.md` |

## 决策与交接
默认不新增 ADR，也不在 RFC、评审或任务单中续编 ADR 编号。已有决定仍有效，引用具体章节即可。常规取舍随提交说明，明确否决的常见方案就近写一句，进度留在现有交接处，方法进相关 skill，能验证的约束进测试。只有代码无法解释、跨系统或跨端且长期难以逆转的重大决定才单写 ADR，限 40 行、2048 字节。未确认的提案不算决定。

## 全局纪律
- **5 条产品铁律**：见 `.acceptance/notes.md` §4（先 1:1 还原再优化；先跑起来再跑好再跑快；拒绝过早优化；面向 10 岁玩家禁开发者文案；新号 `step 0~6` HUD 零重叠门禁）。
- **主工作区只读 + 树外 worktree 写入**：禁止直接在主工作区改代码或切分支。一律用 `scripts/loop/wt.sh new <prefix>/<slug>` 落到 `../shaonian-jinglingwang-worktrees/<slug>/`（Orca 建在 `~/orca/workspaces/` 属已声明例外）。
- **合并策略**：`rebase main` 后主工作区 `git merge --ff-only`，合并后立即清理 worktree 与本地分支。
- **发布门禁（阶段一：半自动）**：上线前必须经 `scripts/loop/preflight-deploy.sh` 校验 `main` 干净 + `npm run build` + `proof net --all` 全绿 + 独立 UI/UX 截图审查通过，并**获用户明确拍板**后才可部署与发群。
- **受保护文件**：`.acceptance/layers.json` 中 `protect` 列表（`package.json`、`tsconfig*.json`、`eslint.config.*`、`tests/**` 等）未经明确授权不改动。
- **安全红线**：严禁在仓库或输出中写入/打印明文 token；管理接口保持 fail-closed（`403`）；外部静态资源 CDN 桶仅放媒体资源，**严禁**上传可执行 JS/CSS。
- **发群安全**：`scripts/loop/announce-release.sh` 默认 `--dry-run`，禁止在未批准时向真实 QQ 群发消息。

## 反模式
- 直接在 `main` 上边改边跑 `deploy.sh`（会把未完成代码或红灯测试直接推给在线玩家）。
- 把 QQ 群玩家每一条许愿都照单全收，不对照 `research/spec/` 判断是否违背原版。
- 写代码的同一个 agent 顺手宣布“UI 看起来没问题”，不跑真浏览器截图检查。
- 在游戏界面、更新日志或群公告里暴露内部术语（如 `WebSocket/SQLite/409/CDN/重构/原版实证`）。
- 用 `pkill -f` 杀临时测试服务（一律按精确 PID `kill`）。

## 本文档不写什么
- 协议字段与游戏数值 → `shared/`、`src/data/`
- 实时进度、提交历史、在线人数 → `git log`、`scripts/check-feedback.sh`
- 版本更新明细 → `releases/changelog.json`
- 分诊与发布细则见 `agents/skills/triage-collector/SKILL.md` 和 `agents/skills/release-publisher/SKILL.md`
- 个人本机覆盖项 → `AGENTS.local.md` → `local/`（不入库）

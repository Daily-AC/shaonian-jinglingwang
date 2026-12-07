---
name: release-publisher
description: 校验更新日志单真源、执行预检门禁与生产部署、核验线上健康，并在获得明确批准后通过 OneBot v11 通道向社区 QQ 群发送「简述 + 详情链接」更新公告。
---

# release-publisher — 发版与群公告执行手册

## 硬前提（阶段一：半自动）
- **必须先获得用户在当前会话中的明确批准**，才可执行真实部署或 `--send` 发群。
- 严禁在 `main` 脏树、红灯测试或 `ui-ux-reviewer` 未 `PASS` 时发布。

## 标准流程

1. **核对更新日志单真源（`releases/changelog.json`）**
   - 确认最新一条 `version`（语义化版本号，如 `v0.3.3`）、`date`、`title`、`summary`（3~5 条简短玩家向要点）、`sections`（`新增`/`修复`/`优化`）已准确反映本次改动。
   - 文案必须面向 10 岁玩家，**零**开发者术语、**零**裸 Markdown、**零** `forbiddenMeta` 禁词。

2. **预检与上线**
   - 预演检查（不触碰线上）：
     ```bash
     ./scripts/loop/preflight-deploy.sh --dry-run
     ```
   - 获得用户批准后正式发布（自动加单实例锁、验干净 `main`、校验 changelog、构建、跑 `proof net --all`、可选跑 FTUE 门禁、部署并回验 `/api/health`、`/updates`、`/api/changelog`、`/api/admin/feedback -> 403`）：
     ```bash
     ./scripts/loop/preflight-deploy.sh
     ```

3. **预览并发送 QQ 群更新公告**
   - 先运行默认 `--dry-run` 预览完整文案、字数、安静时段与去重状态：
     ```bash
     ./scripts/loop/announce-release.sh
     ```
   - 确认文案简洁准确、`/updates#<version>` 已线上返回 `200` 且用户明确批准发群后，再执行：
     ```bash
     ./scripts/loop/announce-release.sh --send
     ```
   - 遇到安静时段（`23:30–08:30` CST）或 60 分钟冷却拦截时，默认顺延到次日合并发版；仅在用户明确要求紧急通知时才加 `--ignore-quiet-hours` / `--ignore-cooldown`。

4. **回执汇报**
   - 报告上线 commit hash、线上 `/api/health` 摘要、`/updates#<version>` 链接，以及群公告发送结果（或 dry-run 状态）。
   - 若线上健康检查失败，立即停止发群并报告错误与回滚 commit。

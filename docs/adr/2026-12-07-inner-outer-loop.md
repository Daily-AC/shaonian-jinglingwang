---
category: engineering-paradigm
last-reviewed: 2026-12-14
---

# ADR-001：内外循环开发边界与半自动发布门禁

## 决定
正式服反馈由维护者只读采集、核实、隔离修复并独立复核。负责人决定产品方向和上线范围。历史并行分工不再是默认流程。`releases/changelog.json` 为网页、游戏内公告、QQ 群三端更新日志唯一真源。

## 毙掉的方案
- **照单全收玩家群许愿**：会破坏 2013–2014 原版设定与数值平衡，核实版本、玩家实际操作、历史依据和影响后分诊（`ACCEPT-AUTO / ACCEPT-BATCH / DEFER / REJECT / ESCALATE`）。
- **第一阶段即全自动部署与自动发群**：线上风险过高，且容易逐提交刷屏触发群风控。
- **采集即推进高水位游标**：中断会吞漏玩家反馈；必须等评审报告落盘后显式 `--commit-cursor`。

## 不可逆红线
- 未获负责人明确拍板，严禁真实上线或向 QQ 群发公告（`announce-release.sh` 默认 `--dry-run`，真实 `--send` 须受版本号去重、安静时段、冷却和字数上限保护）。
- 写代码者严禁自审门 B 视觉审查；部署必须持 `.shots/deploy.lock` 串行执行。

## 机检守卫与细节去处
- 门禁脚本：`scripts/loop/preflight-deploy.sh`、`proof net --all`、`scripts/verify-ftue-bbox.mjs`。
- 采集、分诊与发版实操手册：`agents/skills/inner-loop/SKILL.md`、`agents/skills/release-publisher/SKILL.md`。

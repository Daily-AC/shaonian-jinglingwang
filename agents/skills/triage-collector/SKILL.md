---
name: triage-collector
description: 增量拉取社区 QQ 群（OneBot v11）、游戏内意见信箱（含截图）与客户端报错遥测，对照 2013–2014 原版规格与 5 条铁律做批判性评审，输出五档分诊报告。
---

# triage-collector — 反馈收集与批判性评审

## 核心原则
- **不要当传话筒或许愿池**：每一条玩家反馈都必须核对事实、代码现状与 `research/spec/` 原版设定，敢于 `REJECT` 与 `DEFER`。
- **只读采集**：本 skill 严禁修改业务代码、严禁写生产库、严禁向 QQ 群发消息。
- **不吞漏反馈**：先落盘报告，最后再推进游标。

## 标准流程

1. **只读预览增量收件箱**
   ```bash
   node scripts/loop/collect-inbox.mjs --pull-images --out .shots/loop_reports/inbox_latest.md
   ```
   - 首次初始化或想回看全量时可加 `--all`（不修改游标）。
   - 若拉到玩家上传的反馈截图（`.shots/player_feedback_imgs/`），必须用读图工具逐张查看再下结论。

2. **核查与去重**
   - 合并同一问题的多条群聊/信箱重复上报，标注上报人数与代表截图/报错 ID。
   - 对照 `git log -n 20 --oneline` 过滤掉“已修复但玩家尚未刷新旧页面”的历史问题。
   - 对照 `research/spec/` 与 `src/` 核实属于“真实 bug”、“缺指引”还是“原版就是如此”。

3. **按 ADR-001 五档量表定级**
   - `ACCEPT-AUTO`：确凿 bug / `client_error` / HUD 重叠 / 开发者文案污染（附复现路径与涉及文件）。
   - `ACCEPT-BATCH`：克制且忠于原版的小体验优化。
   - `DEFER`：合理但属远期内容或低优先级。
   - `REJECT`：违背 1:1 原版、破坏平衡、过早优化、重复或无依据（**必须写清拒绝理由**）。
   - `ESCALATE`：数值经济大改、新增大系统、架构迁移、改库或改受保护测试（附 2~3 个选项与推荐项）。

4. **输出报告并推进游标**
   - 将评审报告写入 `.shots/loop_reports/<YYYYMMDD-HHMM>-triage.md`。
   - 报告写完后执行：
     ```bash
     node scripts/loop/collect-inbox.mjs --commit-cursor --quiet
     ```
   - 返回简洁摘要：新增条数、各档清单、是否需要立即修复、是否有 `ESCALATE` 项。

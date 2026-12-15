# 《少年精灵王》项目入口

## 先确定工作对象

- **线上正式服（双线之一：创新演进与日常维护）**。现有 `src/`（含 `src/v2/`）同时承载玩家故障修复、兼容存档与开放式创新迭代——可以持续打磨新玩法、视觉与特效，并将 `src/v2/` 中已做好且经验证的界面、美术与动效分批迁入正式服。正式客户端已使用 `BattleV2Adapter` 与 `PvpBattleV2`，不能按目录名删掉 V2，也不得将未经云端存档对接和实测复核的演示草稿整包切换上线。核对已部署版本和实际提交，本地 `main`、标签、公告和线上产物可能不同。
- **原版 1:1 复刻（双线之二：独立长期慢磨）**。面向原版 1:1 考据还原的长期独立路线，与线上正式服创新线并行不互卡。下一次明确开工时从空的独立工程起步并在这里登记唯一入口，不默认继承旧前端或 V2 演示存档；现有 `server/`、`shared/` 通过已验证的接口复用，玩法、数值和素材逐项核实来源、适用性与使用权限。整理规则或资料本身不授权开工。
- **资料研究**。`research/` 包含历史材料、二手整理和过去的推测。按问题查原始出处。没有依据就标明未知，主动改动单独说明。旧分支、旧任务单、历史设计稿与本地预览均不能替代项目决定。

先说明本次要改变哪一段玩家经历、如何观察结果。一次认可只适用于当时看过的范围。收到局部反馈先查相同问题的原因，避免把一句评价扩写成所有页面的硬规则。只有局部证据时，别扩到整批。

## 从哪里查

| 任务 | 入口 |
| --- | --- |
| 开发、验收、故障复现 | [.acceptance/notes.md](.acceptance/notes.md)，区分新号、示例档与实际玩家 |
| 玩家文案 | [用语核查](research/bible/09_player_copy_purge_audit.md)，按现有场景复核 |
| 存档、同步、账号 | `src/engine/slotEntryFlow.ts`、`shared/`、`server/`，必要时查[存档决定](docs/adr/2026-12-09-cloud-authoritative-save-architecture.md) |
| 反馈巡检、正式服修复 | [分诊](agents/skills/triage-collector/SKILL.md)、[维护](agents/skills/inner-loop/SKILL.md) |
| 独立界面审查、发布 | [审查](agents/skills/ui-ux-reviewer/SKILL.md)、[发布](agents/skills/release-publisher/SKILL.md) |

`AGENTS.md` 与本文件共用同一份内容。项目 skill 只维护 `agents/skills/` 源文件。两个宿主入口为符号链接。默认不新增 ADR，不续编编号。已生效的存档、发布和安全决定继续有效。

## 工作区与安全

- 主工作区只读。用 `scripts/loop/wt.sh new <prefix>/<slug>` 建树外工作区，Orca 独立工作区亦可。验收后 rebase main、快进合并，仅清理本次干净的工作区和分支。保留其他会话的修改。
- 未经明确授权不改 [.acceptance/layers.json](.acceptance/layers.json) 的 `protect` 文件。不得靠削弱断言或跳过检查获得通过。
- 线上只读。使用本地临时库和测试账号，临时服务按 PID 停止。修改存档前用旧版实际生成的数据验证读取、重登和隔离。禁止打印或提交密钥、玩家资料及私人运维配置。管理接口默认拒绝未授权访问，外部静态桶只放媒体。
- 玩家更新日志唯一来源是 `releases/changelog.json`。上线前运行 `scripts/loop/preflight-deploy.sh`，要求干净主线、构建、五层检查、存档专项、浏览器回归及独立审查。作者不能自审。上线和群公告分别需要明确批准。没有授权只可本地预演。

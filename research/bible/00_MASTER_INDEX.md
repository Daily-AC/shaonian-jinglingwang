# 《少年精灵王》（Sinomon Master / 92jlw.com）全量考古圣经与代码级规格总索引

> 历史整理，含当时的推断与建议。核对原始出处后再引用，不作为现行开发指令或验收标准。见[资料索引](../README.md)。

> **建档日期**：2026-12-07 · **基线版本**：2012-08-18（趣丸网络成立）/ 2013-02-21（开服）→ 2014-09-04（最终周更《中秋庆典》）  
> **采集原则**：100% 一手原始证据驱动（7k7k 活体 8 大专区 + Wayback 4399 零断档周更 + 47/47 4399 高清 HTML5 MP4 + 百度百科 7,149 行 + 百度贴吧 300+ 贴 + 抖音/小红书/知乎 + 本地 V2 CDP 实机 27 屏）；**全程 0 验证码/反爬绕过**；未留存 SWF 常量均诚实标注 `[UNVERIFIED / 存疑]`。  
> **总规模**：**8 卷圣经文档（~348 KB）** + **14 份校验通过的结构化 JSON + 1 份严格 TypeScript 契约（1.41 MB）** + **165+ 张全新高清原版实机截图** + **210 张真透明原版 RGBA 精灵立绘**（100% 映射完成）。

---

## 一、8 卷圣经文档（`research/bible/`）

| 卷号 | 文件 | 大小 | 核心内容 |
| :---: | :--- | ---: | :--- |
| **00** | [`00_MASTER_INDEX.md`](00_MASTER_INDEX.md) | — | 本总索引（含文档、JSON/TS 规格书、联系表、原始语料地图） |
| **01** | [`01_home_and_manor.md`](01_home_and_manor.md) | 54 KB | **小屋 24 篇 + 庄园 19 篇**全规则/路径/数值（含**庄园召唤阵**每日免费宠、种植/采摘/修炼/大餐/护符/繁殖/星座/装修/打造、庄园卡牌/破案骰子棋/烹饪/出海/12 小游戏） |
| **02** | [`02_towns_routes_arena_challenge.md`](02_towns_routes_arena_challenge.md) | 50 KB | **12 城镇 + 14~21 号公路**（含**15 号公路温泉**）、**竞技中心 16 项**、**闯关中心 14 项**、**活动中心 12 项**、**VIP 乐园 21 项**与 `zn` 新手指南 |
| **03** | [`03_events_and_activities.md`](03_events_and_activities.md) | 38 KB | 7k7k 全站 111 列表页审计、**破解 2014-05-21 联运服关服悬案**、三大用户记忆深挖（**仙女鹿/美草鹿、召唤阵、温泉红白蛋**）、5 阶段版本编年史、12 大可复用活动原型 |
| **04** | [`04_late_systems_and_economy.md`](04_late_systems_and_economy.md) | 27 KB | **小屋 5 合 1 三阶「猎命式」统一引擎**、家族全架构（6 官职/4 科技 `+4,000` 战力/果园/牧场/BOSS）、**特性系统**（满级可装备）、**6 槽精灵装备**、10 维战力、第六周目刻印、三代繁殖、全货币与点卡（实锤 **金币=贝壳**） |
| **05** | [`05_original_ui_visual_spec.md`](05_original_ui_visual_spec.md) | 49 KB | **47/47 4399 高清 MP4 像素级 UI 规范**：4 大材质家族、**战斗胜利结算窗 (`476×344`)**、**战败「战术分析」**、**`3×4` 奶油金精灵道具格**、双 `强/弱` 角标、动漫分格拉幕、2014 6 星评定、100% 音轨审计 |
| **06** | [`06_cross_platform_deep_findings.md`](06_cross_platform_deep_findings.md) | 33 KB | `ego-browser` 跨平台考古：4399 停更冻结实证、**停服窗口 `2014-09-28~12-07`**、4399 移动版孤立 `LIVE 200` 精灵页、Wayback 唯一原始 `Client.swf/Close.swf`、贴吧 50 深度贴 + 25 零水印原图、**`5 EV = 1 能力`** 纠偏、抖音/小红书玩家高赞回忆 |
| **07** | [`07_world_story_dex_formulas.md`](07_world_story_dex_formulas.md) | 31 KB | 9 章 90 节剧情、51 节点世界拓扑、24 道馆 + 12 馆超进化、100 道具/25 货币、16×16+`圣` 属性表、16 项 V2 代码偏差、**484 图鉴与 210 张 RGBA 覆盖率（93 只未导入！）** |
| **08** | [`08_v2_ui_ux_gap_audit.md`](08_v2_ui_ux_gap_audit.md) | 53 KB | V2 实机 27 屏无情审计：专题深潜 **道具使用页**（17/17 截断、0 真图、战内溢出 382px 且不能奶后备/满 PP 烧回合）与 **战斗胜利页**（7 行空 `—`、无 EXP 条、学技右列爆框、紫球变红球、气泡遮珍珠），含 36 条精确缺陷 |

---

## 二、代码级与机器可读规格书（`research/spec/`）

| 文件 | 类型 / 规模 | 用途 |
| :--- | :--- | :--- |
| [`game_bible.types.ts`](../spec/game_bible.types.ts) | TypeScript (`strict` 0 错) | 全游戏契约类型：14 大可复用引擎、4 大材质家族、5 合 1 猎命配置、战斗状态机、操作路径与重设计接口 |
| [`module_registry.json`](../spec/module_registry.json) | **169 个规范模块** | 合并 133 个八大专区 + 36 个核心/后期模块，映射至 **14 个可复用引擎**、V2 现状（`6/35/1/127`）与 **V3 四阶段路线** |
| [`operation_paths.json`](../spec/operation_paths.json) | **5 嵌套循环 + 10 核心路径** | 微/局/日/周/大师五层留存闭环 + 逐点击步骤 + V2 vs V3 点击步数基准 |
| [`ui_material_and_redesign_spec.json`](../spec/ui_material_and_redesign_spec.json) | **4 材质 + 10 屏重设计** | HEX/切角/描边/Toast 禁压规则 + 背包/战内道具/喂食/胜利/收服/战败/学技/召唤阵/温泉/猎命精确分区 |
| [`cross_source_reconciliations.json`](../spec/cross_source_reconciliations.json) | **18 条冲突消歧** | 统一解决 `2014-05-21`、`仙女鹿`、`武士袋鼠/雪神卫`、`金币=贝壳`、`100 vs 1000 珍珠`、`5 EV=1`、`255 vs 252`、`3×4 vs 3×3`、`草晶兽` 等 |
| [`modules_zone8.json`](../spec/modules_zone8.json) | 133 模块 (136 KB) | 7k7k 八大专区原始精细结构化字段 |
| [`events_catalog.json`](../spec/events_catalog.json) | **103 条活动** (77 KB) | 12 大可复用活动原型完整目录 |
| [`patch_timeline.json`](../spec/patch_timeline.json) | **66 个版本里程碑** (52 KB) | `2012-08-18 → 2014-09-28` 编年史 |
| [`story_9chapters.json`](../spec/story_9chapters.json) | **90 节主线** (107 KB) | 9 章 90 节 + 3 外传 + 6 后期系列（含 6 位三国名将） |
| [`world_topology.json`](../spec/world_topology.json) | **51 节点 / 62 边 / 24 馆** | 趣丸岛全拓扑、12 馆超进化顺序、选服修正 |
| [`items_and_economy.json`](../spec/items_and_economy.json) | **25 货币 / 100 道具** | 含 `inBattle / outOfBattle / target` 可用性标记 |
| [`battle_mechanics_and_formulas.json`](../spec/battle_mechanics_and_formulas.json) | 16×16+`圣` + 16 项偏差 | 全战斗与养成公式及 `src/engine/core.ts` 精确行号对比 |
| [`pokedex_462_status.json`](../spec/pokedex_462_status.json) | **484 精灵 / 210 RGBA** | 462 主表 + 22 `#488+`；标出 **93 只（145 文件，含 51 对原+异）未导入原版真透明立绘** |
| [`audio_inventory.json`](../spec/audio_inventory.json) | 47 MP4 全检 + 30 合成目标 | 2 首实证原版 BGM + 8 首待合成 BGM + 22 音效槽位 |
| [`v2_ui_defects.json`](../spec/v2_ui_defects.json) | **36 条缺陷** (`11 P0 / 23 P1 / 2 P2`) | 绑定源码行号、像素度量、实机截图与 V3 修复方案 |

---

## 三、核心可视化参考联系表

- **原版 4399 1080p/1120p 胜利/道具/战术分析**：[`sheet_ref_victory_and_items.jpg`](../archive/ui_refs_2014/sheet_ref_victory_and_items.jpg)
- **原版战斗 HUD / 拉幕 / 暴击飘字 / 强弱标**：[`sheet_ref_battle_hud.jpg`](../archive/ui_refs_2014/sheet_ref_battle_hud.jpg)
- **原版 2014 大世界 / 完整地图 / 蓝钢副本 / 零 HUD 场景**：[`sheet_ref_world_and_modals.jpg`](../archive/ui_refs_2014/sheet_ref_world_and_modals.jpg)
- **原版精灵背包（含 `ID:339 美草鹿`）/ 服装 / 温泉 / 道馆**：[`sheet_ref_pet_and_shops.jpg`](../archive/ui_refs_2014/sheet_ref_pet_and_shops.jpg)
- **7k7k 八大专区 40 张实机截图**：[`sheet_zone8_ui.jpg`](../archive/zone8_imgs/sheet_zone8_ui.jpg)
- **贴吧新抢救 25 张零水印原生 Flash 图（含庄园召唤阵 5P）**：[`sheet_ego_v2_rescued.jpg`](../archive/ego_v2/sheet_ego_v2_rescued.jpg)
- **V2 痛点实拍（道具全流程）**：[`sheet_v2_items_all.jpg`](../../.shots/v2_audit/sheet_v2_items_all.jpg)
- **V2 痛点实拍（胜利 / 收服 / 战败 / 学技爆框）**：[`sheet_v2_victory_all.jpg`](../../.shots/v2_audit/sheet_v2_victory_all.jpg)
- **V2 其余 16 个暗褐同质化弹窗**：[`sheet_v2_all_other_modals.jpg`](../../.shots/v2_audit/sheet_v2_all_other_modals.jpg)

---

## 四、原始落盘语料目录（供离线复检与 V3 脚本直接读取）

- [`research/archive/zone8_full_corpus.json`](../archive/zone8_full_corpus.json)（184 篇全文，含 128/128 八大专区 + 39/39 小编 + 14 `zn`）
- [`research/archive/7k7k_corpus.jsonl`](../archive/7k7k_corpus.jsonl)（351 篇全文 / 146,561 字 / 0 乱码）
- [`research/archive/4399_weekly_updates_wb.jsonl`](../archive/4399_weekly_updates_wb.jsonl)（28 篇 4399 Wayback 零断档周更 / 79,629 字 / 0 乱码）
- [`research/archive/rgba_sprites/`](../archive/rgba_sprites)（210 张无水印原版真透明 RGBA 精灵立绘）
- [`research/archive/ui_refs_2014/`](../archive/ui_refs_2014)（100 张 1080p/1120p 关键帧 PNG）
- [`research/archive/ego_v2/`](../archive/ego_v2)（26 份 JSON + 25 张贴吧零水印原图）
- [`research/archive/scripts/audit_v2_painpoints.mjs`](../archive/scripts/audit_v2_painpoints.mjs)（可重复运行的 CDP 交互态验收脚本——V3 必须把它升级成回归门禁！）

> **注**：本轮纯调研阶段未改动 `src/`、`public/`、`dist/` 或 `package.json`。历史小口径修正详见 [`cross_source_reconciliations.json`](../spec/cross_source_reconciliations.json)（如 `REC-08` 像素确认小屋大餐第 1 轮为 `100 珍珠` 而非 `1,000`；`REC-10` 确认精灵道具为 `3×4=12` 格而非 `3×3`）。

# 历史资料索引

[开局至首捕复核](first-catch-evidence.md)对照了旧录像、渠道指南、六个修复前的新号，以及维护候选的重进结果。请先区分历史观察、维护端行为和设计推测。

这些整理用于查找出处，包含不同年代、不同渠道的材料和早期实现推测。证据只说明实际出现的内容。截图不能说明点击后的行为，收录数量也不代表功能完成度。涉及交互或数值，请回查原始材料，注明不确定处。当前要求见[验收说明](../.acceptance/notes.md)。

> 许可与版权边界详见根目录 [NOTICE](../NOTICE)：原创文字整理与 JSON/TS 规格采用 **CC BY-NC-SA 4.0**，历史抓包参考图/视频/音频仅用于非商业研究与历史存档。

---

## 一、仓库内直接可读档案（随 `git clone` 获取）

### 1. 系统研究圣经（`research/bible/`）

| 文件 | 内容概览 |
| --- | --- |
| [FULL_GAME_RESEARCH_BIBLE.md](bible/FULL_GAME_RESEARCH_BIBLE.md) | 全游戏总览精编圣经（跨卷核心结论汇总） |
| [00_MASTER_INDEX.md](bible/00_MASTER_INDEX.md) | 考古总索引、文档与 JSON 规格书映射表 |
| [01_home_and_manor.md](bible/01_home_and_manor.md) | 我的小屋（24 篇）+ 精灵庄园（19 篇）：召唤阵、种植、修炼、大餐、繁殖、星座、小游戏 |
| [02_towns_routes_arena_challenge.md](bible/02_towns_routes_arena_challenge.md) | 12 城镇 + 14~21 号公路（含 15 号公路温泉）、竞技/闯关/活动中心与 VIP 乐园 |
| [03_events_and_activities.md](bible/03_events_and_activities.md) | 7k7k 全站活动列表审计、版本编年史与 12 大可复用活动原型 |
| [04_late_systems_and_economy.md](bible/04_late_systems_and_economy.md) | 猎命式小屋引擎、家族架构、特性、6 槽装备、战力构成、三代繁殖与货币体系 |
| [05_original_ui_visual_spec.md](bible/05_original_ui_visual_spec.md) | 47 部高清实况像素级 UI 视觉规范、四大材质家族与音轨审计 |
| [06_cross_platform_deep_findings.md](bible/06_cross_platform_deep_findings.md) | 4399 / 7k7k / Wayback / 贴吧 / 短视频跨平台交叉考据与公式纠偏 |
| [07_world_story_dex_formulas.md](bible/07_world_story_dex_formulas.md) | 9 章 90 节剧情、51 节点世界拓扑、24 道馆、100 道具、484 图鉴与覆盖率 |
| [08_v2_ui_ux_gap_audit.md](bible/08_v2_ui_ux_gap_audit.md) | 早期原型与原版 UI/UX 差距逐项审计 |
| [09_player_copy_purge_audit.md](bible/09_player_copy_purge_audit.md) | 玩家可见文案净屏清单（消除开发者术语与元叙事污染） |

### 2. 机器可读规格书（`research/spec/`）

共 14 份 JSON 规格与 1 份 TypeScript 类型定义 [game_bible.types.ts](spec/game_bible.types.ts)：

- 世界与剧情：`world_topology.json` · `story_9chapters.json` · `patch_timeline.json`
- 精灵与战斗：`pokedex_462_status.json` · `battle_mechanics_and_formulas.json` · `../sprites-raw.json`
- 系统与模块：`module_registry.json` · `modules_zone8.json` · `operation_paths.json` · `events_catalog.json`
- 经济与道具：`items_and_economy.json`
- 视听与 UI：`ui_material_and_redesign_spec.json` · `v2_ui_defects.json` · `audio_inventory.json`
- 冲突裁决：`cross_source_reconciliations.json`

### 3. 专题调研报告与汇总联系表（`research/`）

- 专题报告：`lore-world-maps.md` · `sprites-and-types.md` · `mechanics-and-ui.md` · `video-audio-refs.md` · `video-deep-archive.md` · `full-site-archive-report.md` · `ego-deep-archive.md` · `game-design-methodology.md` · `remake-precedents.md` · `ux-audit-v1.md`
- 汇总联系表：`rgba_sheet.jpg` · `sheet_gen_*.jpg` · `sheet_v2_*.jpg` · `sheet_v3_*.jpg` · `strip_*.jpg`

---

## 二、原始大素材资料包（GitHub Release `archive-2026-12`）

为避免仓库体积膨胀，**555 MB（压缩后 519 MB，共 1,274 个文件）** 的原始二进制素材托管在 GitHub Release：

👉 **[https://github.com/Daily-AC/shaonian-jinglingwang/releases/tag/archive-2026-12](https://github.com/Daily-AC/shaonian-jinglingwang/releases/tag/archive-2026-12)**

| 压缩包 | 压缩体积 | 解压目录 | 文件数 | 内容说明 |
| --- | ---: | --- | ---: | --- |
| `research-raw-videos-and-dumps.tar.gz` | 238 MB | `research/raw/` | 135 | 原始攻略实况视频与原始抓取数据 |
| `research-site-archive.tar.gz` | 196 MB | `research/archive/` | 650 | 历史攻略站归档页面与原版图鉴精灵图 |
| `research-visual-refs-and-crops.tar.gz` | 40 MB | `research/refs/`, `ref_crops/`, `h3_inputs/` | 355 | 贴吧无水印原图、封面/UI 裁切参考与动画首帧 |
| `research-video-frames.tar.gz` | 30 MB | `research/frames/` | 104 | 实况录像抽取的 HUD/战斗/场景参考帧 |
| `research-audio-refs.tar.gz` | 15 MB | `research/audio/` | 30 | 提取的原版/参考 BGM 与音效素材 |
| `SHA256SUMS.txt` | <1 KB | — | 1 | 全部压缩包的 SHA-256 校验值 |

### 下载并还原到 `research/` 目录

```bash
# 使用 GitHub CLI 一键下载到临时目录并校验解压
mkdir -p /tmp/snjlw-archive
gh release download archive-2026-12 \
  --repo Daily-AC/shaonian-jinglingwang \
  --dir /tmp/snjlw-archive

cd /tmp/snjlw-archive && shasum -a 256 -c SHA256SUMS.txt

# 解压到本仓库 research/（这些目录已在 .gitignore 中，不会弄脏 git status）
for f in /tmp/snjlw-archive/*.tar.gz; do
  tar -xzf "$f" -C /path/to/shaonian-jinglingwang/research/
done
```

---

## 三、如何补充新的考古资料？

如果你手里还有当年留存的**游戏截图、录屏、Flash 缓存（`.swf`）、精灵表、台词记录、BGM 音频或准确记忆**：

1. 直接开一个 [「童年记忆 / 考古素材投稿」Issue](../.github/ISSUE_TEMPLATE/archive_submission.yml)，附上图片/外链与来源说明；
2. 或直接编辑 `research/bible/` / `research/spec/` 中对应文件提交 PR，注明**信源与考据时间**（避免未证实的二手传闻混入规格真源）。

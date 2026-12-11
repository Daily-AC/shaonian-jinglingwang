---
category: art-direction
last-reviewed: 2026-12-12
---

# 《少年精灵王》V2 阳光热血视觉圣经（Art Bible）

> **分工边界**：[v2-lessons-and-checklist.md](./v2-lessons-and-checklist.md) 管「工程完成度」（抠图、锚点、ESC 栈、HUD 安全区）；**本文档管「审美方向与少年气」**——亮不亮、燃不燃、像不像 2013 原版《少年精灵王》。  
> **唯一像素锚点板**：[v2_sunny_style_anchor.png](./assets/v2_sunny_style_anchor.png)（所有日常/剧情/养成新图生图时**必喂参考**）。

---

## 一、核心调性一句话

**周六早晨九点的晴空少年热血精灵漫**——明快、暖脆、有角色情绪与破框张力；**绝不是**中世纪暗金页游、冷蓝科幻后台或关灯看 PPT。

实测反差（来自仓库既有已验收素材）：

| 资产 | 中心均色 | 相对亮度 `L` | 结论 |
| --- | --- | --- | --- |
| `public/assets/v2/onboarding/sunny_auth_card.png` | `#FDFAEE` | **`0.981`** | 阳光正式母版基准 |
| `public/assets/v2/ceremony/sunny_evo_scroll.png` | `#F2EEDF` | **`0.936`** | 阳光正式母版基准 |
| `public/assets/v2/overworld/hud_drawer_panel.png` | `#212F41` | `0.179`（暗 5 倍） | **旧代际暗框，禁止新日常/剧情模块引入** |
| `public/assets/v2/overworld/dialogue_box_v2.png` | `#233245` | `0.191`（暗 5 倍） | **旧代际暗框，禁止新日常/剧情模块引入** |

---

## 二、7 条量化视觉硬规（用于设计、生图与打回）

### 1. 明度配比（60-30-10 Luminance Budget）
- **60% 高明度暖底纸**：`#FDFAEE` ～ `#FFFDF6`（辅助手账纸边 `#F5E8C7`，目标中心亮度 `L >= 0.62`；日常弹窗主画布严禁大片低于 `L = 0.30`）。
- **30% 中高饱和结构色**：晴空结构蓝 `#2B9AF3`（书签、标签、次级按钮、边框嵌条）或暖木琥珀 `#D99B43`。
- **10% 行动爆发色**：烈阳行动金 `#FFB800`（主 CTA、高亮关键字、选中态）与热血爆发朱 `#FF5A36`（VS 切入、热血誓言、红点徽记）。
- **暗色豁免范围**：深藏青/深炭色仅允许用于**极小面积状态徽条**、**高反差战斗底台**或**明确的反派/夜景剧情镜头**，严禁作为日常弹窗与白天剧情的主底板。

### 2. 暖色粗描边 + 干脆硬阴影（Colored Lineart）
- 主轮廓统一 **3～4px 暖深咖色 `#3E1F0D`**（继承原版 `huoxintu.png` 与 `story_海战外传_1.jpg`），禁用死黑 `#000000` 或冷铁灰细线。
- 内部阴影偏暖橙 / 蜂蜜褐 / 浅天蓝，不靠叠黑色压暗导致画面发脏。
- 按钮、贴纸、气泡优先使用**干脆的短距硬边偏移投影**（漫画贴纸感），避免大半径高浓度黑灰虚影把画面糊闷。

### 3. 形状语言与破框（Shape Language & Breakout）
- **日常 / 手账 / 收集（剧情选集、背包、图鉴、装扮、商城）**：饱满微鼓圆角、纸张/便签轻微错落倾角（`-1.5° ～ +2.5°`），主角色或徽章**必须适度破框探出**，打破死板矩形网格。
- **热血 / 开战 / 暴击 / 进化**：**10° ～ 14° 锐角斜切** + 放射 halftone 速度线 + 星芒碎裂；绝不做四平八稳、居中对齐的对称确认表单盒。

### 4. 剧情四镜头文法（Staging over Chrome）
严禁用同一个底部矩形框从头翻到尾，所有剧情按内容自动切入对应镜头语言：
1. **世界观 / 旁白镜头**（对齐原版 `7k7k_574206_游戏背景`）：**全画幅无框插画/CG** + 底部悬浮双色高亮字幕（关键名词放大呈烈阳金 `#FFE15A`）。
2. **日常交谈镜头**（对齐原版 `story_海战外传_1`）：场景里**双人 + 随行精灵同台**（说话者微放大提亮、听话者略退暗半格），底部暖奶油漫画气泡带指向小尾 + 角色旁弹出 `!` / `?` / `♪` / 汗滴动态贴片。
3. **分支抉择镜头**：带性格色温区分的斜切抢答气泡（例如热血橙朱 `#FF6B2B` vs 羁绊晴空 `#2B9AF3`），配小图标与微反向倾角，绝不堆两根完全同色的对称蓝条。
4. **开战切入镜头**：斜切闪电分屏 **VS** 定格，左右大画幅半身切入（主角+伙伴 vs 对手），角落仅留极低存在感的跳过逃生舱；**严禁弹参数明细表单弹窗**。

### 5. 零说明书文案 & 禁用工科控件
- **禁止出现的说明书提示语**（靠跳动指示三角、呼吸发光、倾角悬停传达示能）：`空格 / 回车 / 点击继续`、`等待选择`、`共 X/Y 集` 放进标题以外的副栏统计、`预告片断 · 90 集全收录`、`点击任意处关闭`。
- **禁止出现的工科网页控件**：
  - `1 2 3 … 10` 灰底小圆点轮播分页器（改为彩绘邮票/贴纸票根/书签卡片）；
  - 下划线网页文字链接并排主按钮的弹窗页脚（如战前卡片下的「跳过对战完结本集」）；
  - 未拆件的后台参数表、纯灰禁用态死按钮（锁定项给出可点击跳转引导或清晰漫画印章）。

### 6. 白天遮罩不「关灯」
- 翻开日常弹窗（主线手账、背包、图鉴、装扮、商城）时，背景遮罩优先**低浓度暖晴蓝/柔雾 tint**（如 `rgba(28, 72, 128, 0.32)` ～ `0.42`），保留户外场景的阳光通透感；禁用 `>= 0.65` 的黑灰幕布把白天小镇直接关灯。
- 剧情日常对话镜头**不加**厚重黑边上下渐变幕布；仅顶部极细透明阴影保标题可读。

### 7. 资产代际隔离（Asset Era Registry）
- **阳光正式母版（Sunny V2 — 新模块可直接复用/参照）**：
  - `public/assets/v2/onboarding/sunny_*.png`（`sunny_auth_card.png`、`sunny_name_ribbon.png`、`sunny_orb_cta.png`、`sunny_server_hot.png`、`sunny_server_idle.png`、`sunny_back_circle.png`、`sunny_pill_{l,m,r}.png`、`sunny_quick_chevrons.png`）
  - `public/assets/v2/ceremony/sunny_evo_scroll.png`、`crest_{fire,water,grass}.png`
  - `public/assets/v2/overworld/btn_close_round.png`、`icon_pearl_reward.png`、`icon_stamp_reward.png`、`reward_ribbon_v2.png`、`spot_*.png`
- **旧代际暗框（Legacy Dark — 已在 `scripts/verify-v2-art-discipline.mjs` 上锁）**：
  - `public/assets/v2/overworld/hud_drawer_panel.png`
  - `public/assets/v2/overworld/dialogue_box_v2.png`
  - `public/assets/v2/overworld/dialogue_nameplate_v2.png`
  - `public/assets/v2/overworld/dialogue_choice_btn.png`
  - 仅允许白名单内既有文件暂留；**4.1～6.x 及任何新文件引用直接阻断 CI / `npm run verify:v2`**。`StoryJournalV2` 与 `StoryEpisodePlayerV2` 在 `3.3r` 换皮完成后立即移出白名单。
- **NPC 立绘代际台账（严禁闭眼把 V1 旧小人当重磅立绘放进大框/VS 切入）**：
  - **已重绘 V2 高清（可直接上大特写）**：`player`（`trainer_boy_v2` / `trainer_girl_v2`）、`xiaowu`（`npc_xiaowu_v2`，冷酷劲敌）、`jenny`（`npc_jenny_v2`，2013 双马尾）。
  - **待按 `research/archive/npcs/` 原图重绘（首批 `3.3r` 必先补 `mo`、`emily`）**：
    - `mo`（原图 `gym01_莫老师.jpg`：**严肃酷帅眼镜宗师**，现 V1 `mo.png` 咧嘴傻笑属神态漂移）
    - `emily`（原图 `gym02_艾米丽.jpg`）、`jiggs`（`gym03_吉格斯.jpg`）、`celia`（`gym04_希莉娅.jpg`）、`drj`（`gym05_J博士.jpg`）、`nicola`（`gym23_尼古拉.png`）、`sean`、`drzhang`、`mark`、`allen`、`rock`、`bill`。

---

## 三、新页面硬流程与机械门禁

0. **UI 壳与角色 100% 物理分离（物体一致性铁律）**：生图模型仅生成**无人、无字**的空白透明 RGBA UI 拆件（书本、气泡、按钮、票根、贴片、纯背景）；所有已在库的角色、精灵与地图（`trainer_boy_v2` / `npc_xiaowu_v2` / `npc_jenny_v2` / `huoxintu` / `mo` / `emily` 等）一律在代码里原图直出拼装，**严禁**让生图模型在 UI 或场景图里混画既有角色。
1. **先样板、后代码**：每个新视觉模块（`3.3r`、4.1、4.2、5.1、5.2、6.x）先喂 `docs/assets/v2_sunny_style_anchor.png` + 对应 2013 原图出概念方向，经机主拍板味道对路后，再切独立空白 RGBA 生产素材与写 TSX/CSS。
2. **暗框增量锁**：`npm run verify:v2` 自动拦截白名单外任何引用旧代际暗框贴图的源码。
3. **明度标尺脚本**：对日常弹窗或新面板 PNG 运行：
   ```bash
   python3 scripts/verify-v2-panel-luminance.py <screenshot_or_panel.png> [--crop x0,y0,x1,y1]
   ```
   核心面板区默认要求相对亮度 `mean_luma >= 0.58` 且暗藏青/死黑像素占比 `dark_ratio <= 0.35`，发黑发灰直接返回非零退出码。
4. **独立主美评审（禁止实现者自夸）**：页面出 DPR=2 截图后，必须启动一个**无开发上下文的只读子 agent**（`research`），仅提供成品截图、对应 2013 原图、本文件与下方打分表；**任意一票否决项不通过，先返工再交付给机主**。

---

## 四、独立「主美评审」子 Agent 固定提示词与否决表

召唤独立 `research` 子 agent 时复用以下指令：

> 你是 2D 少年热血精灵游戏（对标 2013《少年精灵王》/《洛克王国世界》/《宝可梦》）的独立美术总监，未参与任何编码，**严禁客套、夸赞或给“虽然…但已经不错”的放水评语**。请读取 `docs/v2-art-bible.md`、`docs/assets/v2_sunny_style_anchor.png`、对应原版截图与待审图，逐项判定 `PASS / FAIL`：
> 1. **第一眼明度与情绪**：像晴空少年冒险，还是闷/沉/暗黑页游？（日常主面板大面积发暗直接 **FAIL**）
> 2. **60-30-10 与描边**：暖奶油亮底占比是否足够？轮廓/投影是否温暖干脆而非黑灰脏糊？
> 3. **去工科味**：是否存在圆点分页器、居中对称表单确认窗、表格墙或「空格/回车/等待选择」等说明书文案？（发现任一项直接 **FAIL**）
> 4. **形状与破框**：构图有无主视觉焦点、轻微动态倾角或角色破框，而非呆板套娃矩形？
> 5. **角色与原版神态**：对比 `research/archive/` 原图，角色表情、发型、服装与色系是否走样（如小武/莫老师傻笑、异色错乱）？（明显走样直接 **FAIL**）
> 6. **遮罩与镜头层次**：白天背景是否被黑蒙层关灯？剧情是否匹配对应镜头文法？
> 7. **文字可读与裁切**：汉字是否清晰无乱码、无撞框角宝石、无截断溢出？
>
> 输出格式：每张图列出 `7 项 verdict + 最多 3 条最刺眼、可直接改动的具体问题`，最后给出总评 `SHIP` 或 `REWORK`。

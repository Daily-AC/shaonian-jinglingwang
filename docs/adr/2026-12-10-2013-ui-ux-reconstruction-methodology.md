---
category: ui-ux-methodology
last-reviewed: 2026-12-10
status: accepted
---

# ADR-003：《少年精灵王》全可达路径 2013–2014 原版 UI/UX 还原方法论与分波路线

## 一、背景与痛点诊断

经过多轮功能开发，《少年精灵王》核心玩法与云端权威存档架构（ADR-002）已基本成型，但在玩家从开屏到终局的全量操作路径上，UI/UX 出现了三类系统性割裂：

1. **视觉语言分裂**：仓内并存 10 个 `*-ghibli.css`（吉卜力水彩奶油卡片，如角色选择、选服、医疗机、PvP、社交、名片、剧情）与早期浑浊暗褐表单（账号登录），跟 2013–2014《少年精灵王》官方 Flash 的「**深绛红木切角 + 锐利银白边 + 暖金羊皮纸 + 亮青蓝科技钢板 + 主题破框手绘**」四材质体系严重打架。
2. **静态切图与工程细节陷阱**：Wave 0（开始游戏页）实战暴露了 7 类高复发工程坑——无内容哈希文件名撞上服务端 `immutable` 强缓存导致新坐标压扁旧图、AI 放大 11–14px 小字笔画畸变、静态底栏残留冻结闪电、阈值抠图撕裂深色图标与残留暗边、`animation-play-state: paused` / `fill-mode: forwards` 在 CSS 级联中死锁 `:hover`/`:active` `transform`、弹窗展开遮挡主按钮、按钮动效频率过急与背景呼吸割裂。
3. **缺少可复用的工业化闭环**：若逐屏凭感觉手写或给 30+ 弹窗各做一套孤立 PSD，既无法维持风格统一，也会在后续迭代中反复踩同一批坑。

## 二、核心决策：双轨还原引擎 + 六阶段闭环方法论

在严格遵守 `.acceptance/notes.md` 五条产品铁律（面向 10 岁玩家零开发者文案、先 1:1 还原再克制增强、舞台内零 `backdrop-filter`、零 `transition: all`、零原生 UI emoji）与 `research/bible/05_original_ui_visual_spec.md` 一手像素规范的前提下，确立 **双轨生产架构** 与 **六阶段闭环工作流**，并接入已安装的 3 个通用游戏学科 skill（`create-game-assets`、`game-ui-ux`、`game-feel`）与本仓 `ui-ux-reviewer`。

### 2.1 双轨生产架构（按界面类型分流，杜绝一刀切）

| 生产轨道 | 适用界面 | 做法 | 核心产出 |
| :--- | :--- | :--- | :--- |
| **Track A：分层图集 / PSD 像素锁位流** | 全屏插画与定制视觉焦点（开始游戏页、世界大地图、开场序幕、领主宠展示、温泉/召唤阵/梦幻之塔转盘等主题底图） | 依据官方原图产出高清主稿与透明图层 → 可复现 Python 提取脚本做 tight-bbox 裁剪、玻璃/底座数学解混、静态假光效剥离与 8 位内容哈希命名 → 精确 `%` TS 清单 + 真实 DOM 小字 + Canvas 实景动效 | `scripts/extract-*.py` + `public/assets/ui/<pack>/*.<sha8>.{png,jpg}` + `src/data/*Manifest.ts` |
| **Track B：2013 四材质真源组件库流** | 全部系统 HUD、战斗主舞台/结算/道具、以及 31 个可达弹窗（彻底取代全部 `*-ghibli.css`） | 提炼统一且零冲突的 2013 Flash 四材质底座（① 皇家深绛红木 `#310D03→#743100` 左上/右下 `30°` 切角 + `1.5px` 锐利银白边 `#D8DCD9` + `18%` 顶玻璃光带 + 渐隐金线属性行 + 点阵道具卡；② 暖金羊皮纸 `#E6B654` + `3×4` 奶油黄道具格 `#F6D484`；③ 亮青蓝六角蜂窝钢板 `#0C4F84→#006AB7`；④ 主题手绘破框艺术字框）+ 官方原版 210 张 RGBA 精灵立绘与矢量图标 | 作用域独立样式 `src/styles/f2013-*.css` + 可复用原语组件（逐步下线 `*-ghibli.css`） |

### 2.2 六阶段可复现闭环（每波必跑）

1. **Stage 0 · 考古取证（Evidence Lock）**：先盘点 `research/archive/`（`ui_refs_2014/` 100 张 1080p/1120p 帧、`ui_panels/` 77 张、`onboarding_ui/` 33 张、`refs/ui/` 65 张、`ego_v2/` 25 张、官方实拍视频），确认像素坐标、四材质归属与原版真实动效；缺失帧诚实标 `[UNVERIFIED]` 并仅由已验证亲缘组件拼装。
2. **Stage 1 · 视觉定靶与分层解构（`create-game-assets`）**：先批准单屏/单家族视觉靶标再批量扩产；剥离底图里冻结的假光效与糊字区域；将「稳固铆在底座上的铭牌/边框」与「可悬浮呼吸的图标/泡泡」物理拆分。
3. **Stage 2 · 确定性提取与 3 底色质检**：所有自定义位图切分一律走版本化的 Python 提取脚本，产出 **8 位 SHA-256 内容哈希文件名**（永久兼容服务端 `Cache-Control: public, max-age=31536000, immutable`）；全部 RGBA 切图必过 `asset_report.py --require-alpha --json` 与 **洋红 `#FF00FF` / 纯白 / 深底三底色联系表**目视检查，杜绝透明撕裂缝与暗边杂块；`≤14px` 中文小字一律擦空原槽、改由真实 DOM 矢量字渲染。
4. **Stage 3 · 像素锁位、流式交互与统一手感（`game-ui-ux` + `game-feel`）**：
   - CSS 严格作用域隔离（过 `scripts/verify-css-collisions.mjs`），0 `backdrop-filter`，0 `transition: all`。
   - **CSS 级联铁律**：外层响应 `:hover`/`:active`/`.is-active` 的节点**禁止**承载任何动画（含 `fill-mode: forwards/both` 与 `animation-play-state: paused`），进场与待机呼吸一律下沉到内层子节点，保证交互形变 100% 生效。
   - **统一呼吸与三档反馈**：全屏待机呼吸对齐 81 BPM 怀旧钢琴的舒缓节拍（`4.4s–4.8s`）；交互与战斗按 `game-feel` 三档（`small` 轻悬停/点击微弹、`medium` 普攻/入包/切换、`large` 暴击全屏闪帧 + 衰减式 `trauma^2` 震屏 + 顿帧 + 立体飘字）分层给反馈；全量支持 `prefers-reduced-motion` 与 `[data-snjlw-quality='smooth']`。
   - **弹窗与安全区纪律（`game-ui-ux`）**：Esc/遮罩/关闭叉号退路一致、弹窗内焦点不乱跑、所有展开气泡/子面板与主 CTA 零遮挡、事件驱动 HUD 杜绝轮询。
5. **Stage 4 · 双守护门验收（机检 + 独立视觉审查）**：
   - **门 A（确定性机检 + 无头真机标量）**：`npm run typecheck` + `npm run lint` + `node scripts/verify-css-collisions.mjs` + `npm run build` + L1–L4 全绿 + `verify-ftue-bbox.mjs` + 无头 Chrome DPR=2 CDP 标量脚本（校验：100% 内容哈希图加载、`aspectDelta < 0.12`、DOM 文字 `scrollWidth <= clientWidth`、任意展开弹窗与主控件包围盒交集为 `0`、`elementFromPoint` 命中、`:hover`/`:active` 的 `getComputedStyle(el).transform` 真实变化、FPS 与帧间动态差分、`0 console/page errors`）。
   - **门 B（独立 `ui-ux-reviewer` 一票否决）**：必须派发未参与编码的独立上下文子 agent，在隔离预览实例上实拍 DPR=2 截图、逐张用读图工具审过 6 条红线并落盘 `.shots/loop_reports/ui-review-<short-sha>.json`。收到 `VETO` 必打回修透并复审至 `PASS`，才允许合入 `main`。
6. **Stage 5 · 复盘沉淀（Retrospective to Playbook）**：每波收尾必须把新踩的真坑追加进本文档第七节「踩坑账本」并升级对应自动化断言，保证同类问题在后续波次里机器自动拦截、永不复发。

## 三、所有用户可达操作路径全量盘点与分波还原路线

按玩家真实游玩旅程与高频度，将 `src/App.tsx` 全部 6 个顶层 `ScreenMode`、战斗主舞台与 31 个 `ActiveModal` 合并归入 **Wave 0 → Wave 6**（共 7 波，每波独立 worktree 开发、独立门 A + 门 B 验收后合入 `main`）：

| 波次 | 用户可达操作路径与涉及组件 | 一手 2013–2014 参考证据 | 主材质与轨道 | 核心改造目标 | 状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wave 0** | **开始游戏封面页**（`SplashScreenPsd` + 收藏/桌面气泡 + 家长须知 + 实时电弧与放射光） | `ego_v2/01_beta_cover`、`08/14/15/18`、`YT_AHh_c--RIpU` | 漫画分格 + 青铜底栏（Track A） | 6 层分层、内容哈希、真实 DOM 公告条、泡泡/铭牌拆离、4.4s 柔和呼吸与实证闪电 | **已完成（待复审合入）** |
| **Wave 1** | **入岛入口全链路**：`LoadingBarOverlay` / `AssetLoadingScreen`（9 球加载）→ `LoginScreen`（登录/注册 + 3 角色卡）→ `ServerSelectScreen`（8 服列表 + `GO!`）→ `PrologueCinema`（3 幕序幕）→ `StarterSelectScreen`（创角登记 + 三主宠进化表） | `detail_login_to_map.jpg`、`7k7k_v1_01b_t010s_server_select.jpg`、`loading_01_9balls_100pct`、`onboarding_ui/7k7k_574254_选择主_1~3` | ① 深绛红木切角 + 发光红金球（Track B 为主 + Track A 9 球/主宠插画） | 淘汰 `char-select-ghibli.css` / `server-select-ghibli.css`；1:1 复原 2013 红木登录页（火红登录球 + 底部 3 角色立绘槽）、红木双列星级选服页（选中紫白高光 + `GO!` + 4 图例）、真 9 球单层 clip-mask 加载条、三主宠官方进化表与「火芯兔」正名 | **下一波（立即启动）** |
| **Wave 2** | **趣丸岛大世界主舞台与四边 HUD**：`WorldStage`、`HomeHud`（左上头像/双货币/行动力/战力 + 预告条、顶中场景胶囊/屏蔽/声音/定时活动、右上精简栏、右下小武 `GO 剧情`、底栏暗炭金边条 + VIP + 聊天/5×4 表情 + 偏中左罗盘地球仪 + 6 图标）、`WorldMapModal`、`DialogueOverlay`、`TutorialSpotlight`、入包/入库非模态轻提示、系统二次确认弹窗、`HealMachine` | `world_01..14`、`modal_04/05/06`、`reward_01/02`、`sheet_ref_world_and_modals.jpg` | ① + ② 羊皮纸 + ④ 世界地图（Track A 大地图 + Track B HUD） | 彻底下线 `heal-machine-ghibli.css` / `quota-ghibli.css` / `session-guards-ghibli.css`；统一 2014 原版四边 HUD 几何与罗盘 `40.8%` 偏左落点；补齐 5×4 聊天表情网格与左下角非模态 `[图标] >> [红黑背包]` 轻提示；保持 FTUE step 0~6 零重叠门禁 | 待排期 |
| **Wave 3** | **核心战斗与战后全链路**：`BattleStage`（双制式开战拉幕/VS 横幅 → 放话抛球 → 顶部双斜切血条/天气/状态胶囊 → 底部 4 张 `18°` 斜切技能卡 + 双色 `强/弱` 角标 + 悬停暗红木 Tooltip → 6 槽换宠栏 → **底栏内嵌式战内道具面板** → 2/3/4 枚动态六边形菜单 → `暴击/克制/微弱/回血` 立体飘字与 `game-feel` 震屏闪帧）+ 胜利 EXP 结算窗（`476×344`）+ 学新技能 + 收服庆贺 + 战败「战术分析」+ 战后 EV 分配 + `MegaEvoCinema` | `battle_01..33`、`victory_01..14`、`defeat_01/02b`、`sheet_ref_battle_hud.jpg`、`sheet_ref_victory_and_items.jpg` | ① + ② 羊皮纸（Track B + Canvas 特效） | 根治 `08_v2_ui_ux_gap_audit.md` 中战斗道具爆框与胜利结算冗余表格；实现 `476×344` 轻量化 2.5s EXP 成长窗（含 `+12%`/`VIP+10%` 徽章与 `战斗力` 火焰横幅）、战败「战术分析」与底栏原地切换式道具栏 | 待排期 |
| **Wave 4** | **核心养成与经济中枢**：`PartyModal`（左 6 宠拖拽卡 + 中立绘/最高形态/跟随/仓库 + 右 6 星评定规则 + 底 4 斜切页签：`精灵资料` 唯一天蓝性格标 / `精灵能力` 6 轴蓝雷达 / `精灵技能` + 技能替换 / `精灵道具` **`3×4=12` 暖奶油黄格** + 原地升级弹框）、`PokedexModal`、`ShopAndCostumeModal`（荣誉商店暖棕点阵道具卡 / 服装 3 列商城 / 邮票 / 背包） | `modal_01/02/10/13/14`、`item_01..04`、`refs/ui/19/28/29/41/70`、`sheet_ref_pet_and_shops.jpg` | ① 深绛红木 + ② 3×4 奶油黄槽（Track B） | 精确 1:1 复原精灵背包四页签（含 `3×4` 暖黄道具格与技能替换 `2×2` vs 列表）、图鉴六维横条、商店暖棕点阵微格与左上高光三角卡、余额不足冷银灰按钮 | 待排期 |
| **Wave 5** | **挑战、竞技与特色玩法大厅**：`BattleCenterModal`（蓝钢 `传说精灵大挑战`、`梦幻之塔` 8 格转盘+7 层宝塔、`极英团` 4 馆主卡、`光照会` 18 关、`田忌赛马`、`勇士竞技场` 4 台）、`PvpArenaModal`（`荣誉之战` 3 斜切英雄栏 + 对角闪电匹配屏）、`HomeWorkshopModal`（小屋 5 合 1 猎命式统一框架 + 养殖/装修/星座）、`V3DailyModals` & `JoyfulModals`（`庄园召唤阵`、`15 号公路温泉` 原木绿池、`经验翻翻乐` 4×3、`幻梦空间` 指针条、`孵蛋室`、`小游戏 6 格蓝钢大厅`、`趣丸时报`、`答题/博物馆/目标/活动中心/VIP`） | `modal_07/08/09/12`、`refs/ui/17/21/25..27/30..52/63..69`、`ui_panels/*`（77 张）、`ego_v2/03..06/18/19/24` | ③ 亮青蓝钢板 + ④ 主题破框手绘 + ①（Track A+B） | 彻底下线 `pvp-ghibli.css`；按玩法语义严格拉开四材质分区（传说/小游戏=蓝钢、温泉/幻梦/召唤=主题手绘、小屋 5 合 1=统一红木三阶引擎），告别「16 个弹窗全长一个暗褐样」 | 待排期 |
| **Wave 6** | **社交、剧情与系统收口**：`TrainerCard`（巧克力奶油菱格可换肤名片）、`SocialModals`（好友/串门/全服榜单）、`Mailbox`、`StoryModal`（章节剧场 + 续播确认框）、`FeedbackModal`（含反馈箱交互修复与 2013 羊皮纸/红木统一视觉）、`UpdatesModal`、`Settings` | `modal_03_player_card_parchment`、`modal_11_movie_continue`、`story_01_cutscene`、`victory_04_new_message` | ④ 巧克力奶油名片 + ① 红木消息窗（Track B） | 下线 `trainer-card-ghibli.css` / `social-ghibli.css` / `story-ghibli.css`；统一系统弹窗质感、清理全部残余旧 CSS，完成全路径回归体检 | 待排期 |

## 四、外部学科 Skill 与本仓技能的协作分工

| 技能 | 层级 | 在本方法论中的职责 |
| :--- | :--- | :--- |
| `ui-reconstruct-2013` | 项目级（`agents/skills/`） | 本游戏 UI/UX 还原总控手册：串联 6 阶段流程、强制每波跑完门 A + 门 B 并在收尾更新踩坑账本 |
| `create-game-assets` | 全局（`~/.agents/skills/`） | 风格定靶、资产清单、分批一致性生图、`asset_report.py` 质检与三底色联系表 |
| `game-ui-ux` | 全局（`~/.agents/skills/`） | 锚点与缩放、安全区、弹窗焦点陷阱与屏幕栈、事件驱动 HUD、多分辨率尺寸扫测 |
| `game-feel` | 全局（`~/.agents/skills/`） | 三档反馈矩阵（震屏 `trauma^2`、顿帧、弹性缓动、数字弹跳）与减动效无障碍开关 |
| `visual-acceptance` | 全局（`~/.agents/skills/`） | 先找已知正确值的标量，再用无头 Chrome CDP 把数量出来并实看截图 |
| `ui-ux-reviewer` | 项目级（`agents/skills/`） | 独立新上下文视觉审查员（严禁作者自审），拥有发布与合入前的一票否决权 |

## 五、活体踩坑账本（Wave Retrospective Ledger）

> 每波完成后必须将新发现的真实工程/视觉陷阱追加到此处，并同步补进自动化检查。

| 编号 | 来源波次 | 真实症状 | 根因 | 永久防线（不变量） |
| :--- | :--- | :--- | :--- | :--- |
| **PIT-01** | Wave 0 | 刷新后底栏下陷压扁 50%、公告字全扁、新背景未生效 | `server/app.ts` 对 `/assets/*` 发 `max-age=31536000, immutable`（契约强约束），重导图片未改名导致浏览器用旧图套新 bbox | Track A 所有导出图必须带 8 位 SHA-256 内容哈希文件名；CDP 验收强检 `allHashed === true` 且 `aspectDelta < 0.12` |
| **PIT-02** | Wave 0 | 底栏「健康上网公告」小字笔画扭曲发糊 | AI 放大无法保真 `11–14px` 中文汉字 | 所有 `≤14px` 玩家阅读文字必须擦空底图凹槽，改由高清 DOM 矢量字渲染并强检 `scrollWidth <= clientWidth` |
| **PIT-03** | Wave 0 | `:hover`/`:active`/`.is-active` 放大上浮与压感回弹全部失效 | CSS 级联中 `@keyframes`（含 `animation-play-state: paused` 与 `fill-mode: forwards/both`）优先级恒高于普通 `transform` 声明 | 交互形变外层容器**严禁**挂载动画；进场与循环呼吸下沉至内层子节点；CDP 验收强测悬停/按下 `getComputedStyle(el).transform` 变化 |
| **PIT-04** | Wave 0 | 拆分图标出现横穿屏幕/记事本的透明撕裂缝与底缘暗褐杂块 | 亮度阈值抠图误删深色屏幕/边框并反吃暗底栏阴影；仅在暗底上预览掩盖了孔洞 | 贴边图标使用 4× 超采样闭合轮廓掩膜；所有 RGBA 切片必须过 **洋红 `#FF00FF` / 纯白 / 深底三底色图** + `asset_report.py --require-alpha` |
| **PIT-05** | Wave 0 | 「桌面图标」展开气泡压住中央「开始 START」球 `53×106px` | 仅按视觉估算 `left` 偏移，未对相邻主按钮做包围盒相交检查 | CDP 验收脚本对每个展开气泡/浮层自动计算与主 CTA 包围盒交集，必须严格为 `0` |
| **PIT-06** | Wave 0 | 开始球 1.55s 双拍心跳 + 16fps 闪电 + 铭牌跟着泡泡晃导致底栏焦躁 | 按钮待机频率脱离背景呼吸节拍，且把固定铭牌与悬浮气泡合并成单图抖动 | 待机呼吸全屏对齐 `4.4s–4.8s`（铭牌稳固、仅气泡轻浮）；高频能量感留给 hover / 点击 / 战斗受击 |
| **PIT-07** | Wave 0 | 静态底图里焊死的闪电在动态 Canvas 闪电下出现静止重影 | 提取层未剥离预烘培的静态光效像素 | 凡改用 Canvas/CSS 实时渲染的光效（闪电、星芒、光晕），必须先从底图资产中干净剥离 |

## 六、本文档不写什么

- 具体每一屏的 HEX 色表与像素坐标细表 → `research/bible/05_original_ui_visual_spec.md`、`research/spec/ui_material_and_redesign_spec.json`
- 具体某次审查的截图与 JSON 凭据 → `.shots/loop_reports/ui-review-<short-sha>.json`
- 发布日志与玩家向更新公告 → `releases/changelog.json`

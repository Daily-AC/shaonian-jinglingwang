# 《少年精灵王》2013–2014 UI/UX 分波路线与踩坑账本

> 原存 `docs/adr/2026-12-10-2013-ui-ux-reconstruction-methodology.md`，迁入 `ui-reconstruct-2013` skill 引用层，避免污染 `docs/adr/`。

## 一、全可达路径分波路线（Wave 0 → Wave 6）

每波在独立树外 worktree 开发，经门 A + 门 B 验收后合入 `main`：

| 波次 | 用户可达操作路径与涉及组件 | 一手 2013–2014 参考证据 | 主材质与轨道 | 核心改造目标 | 状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wave 0** | **开始游戏封面页**（`SplashScreenPsd` + 收藏/桌面气泡 + 家长须知 + 实时电弧与放射光） | `ego_v2/01_beta_cover`、`08/14/15/18`、`YT_AHh_c--RIpU` | 漫画分格 + 青铜底栏（Track A） | 6 层分层、内容哈希、真实 DOM 公告条、泡泡/铭牌拆离、4.4s 柔和呼吸与实证闪电 | 已完成（待复审合入） |
| **Wave 1** | **入岛入口全链路**：`LoadingBarOverlay` / `AssetLoadingScreen`（9 球加载）→ `LoginScreen`（登录/注册 + 3 角色卡）→ `ServerSelectScreen`（8 服列表 + `GO!`）→ `PrologueCinema`（3 幕序幕）→ `StarterSelectScreen`（创角登记 + 三主宠进化表） | `detail_login_to_map.jpg`、`7k7k_v1_01b_t010s_server_select.jpg`、`loading_01_9balls_100pct`、`onboarding_ui/7k7k_574254_选择主_1~3` | ① 深绛红木切角 + 发光红金球（Track B 为主 + Track A 9 球/主宠插画） | 淘汰 `char-select-ghibli.css` / `server-select-ghibli.css`；1:1 复原 2013 红木登录页、红木双列星级选服页、真 9 球单层 clip-mask 加载条、三主宠官方进化表与「火芯兔」正名 | 下一波 |
| **Wave 2** | **趣丸岛大世界主舞台与四边 HUD**：`WorldStage`、`HomeHud`、`WorldMapModal`、`DialogueOverlay`、`TutorialSpotlight`、入包/入库轻提示、系统二次确认弹窗、`HealMachine` | `world_01..14`、`modal_04/05/06`、`reward_01/02`、`sheet_ref_world_and_modals.jpg` | ① + ② 羊皮纸 + ④ 世界地图（Track A 大地图 + Track B HUD） | 下线 `heal-machine-ghibli.css` / `quota-ghibli.css` / `session-guards-ghibli.css`；统一四边 HUD 几何与罗盘 `40.8%` 偏左落点；补齐 5×4 聊天表情网格与左下角非模态轻提示；保持 FTUE step 0~6 零重叠 | 待排期 |
| **Wave 3** | **核心战斗与战后全链路**：`BattleStage`（双制式开战拉幕/VS 横幅、底部 4 张 `18°` 斜切技能卡、6 槽换宠栏、底栏内嵌式战内道具面板、六边形菜单、立体飘字与 `game-feel`）+ `476×344` 胜利 EXP 窗 + 学技能 + 收服 + 战败「战术分析」+ 战后 EV + `MegaEvoCinema` | `battle_01..33`、`victory_01..14`、`defeat_01/02b`、`sheet_ref_battle_hud.jpg`、`sheet_ref_victory_and_items.jpg` | ① + ② 羊皮纸（Track B + Canvas 特效） | 根治战斗道具爆框与胜利结算冗余表格；实现 `476×344` 轻量化 2.5s EXP 成长窗、战败「战术分析」与底栏原地切换式道具栏 | 待排期 |
| **Wave 4** | **核心养成与经济中枢**：`PartyModal`（左 6 宠拖拽卡 + 中立绘 + 右 6 星评定 + 底 4 斜切页签 + `3×4` 暖奶油黄道具格）、`PokedexModal`、`ShopAndCostumeModal` | `modal_01/02/10/13/14`、`item_01..04`、`refs/ui/19/28/29/41/70`、`sheet_ref_pet_and_shops.jpg` | ① 深绛红木 + ② `3×4` 奶油黄槽（Track B） | 1:1 复原精灵背包四页签、图鉴六维横条、商店暖棕点阵微格与余额不足冷银灰按钮 | 待排期 |
| **Wave 5** | **挑战、竞技与特色玩法大厅**：`BattleCenterModal`、`PvpArenaModal`、`HomeWorkshopModal`、`V3DailyModals` & `JoyfulModals` | `modal_07/08/09/12`、`refs/ui/17/21/25..27/30..52/63..69`、`ui_panels/*`、`ego_v2/03..06/18/19/24` | ③ 亮青蓝钢板 + ④ 主题破框手绘 + ①（Track A+B） | 下线 `pvp-ghibli.css`；按玩法语义拉开四材质分区 | 待排期 |
| **Wave 6** | **社交、剧情与系统收口**：`TrainerCard`、`SocialModals`、`Mailbox`、`StoryModal`、`FeedbackModal`、`UpdatesModal`、`Settings` | `modal_03_player_card_parchment`、`modal_11_movie_continue`、`story_01_cutscene`、`victory_04_new_message` | ④ 巧克力奶油名片 + ① 红木消息窗（Track B） | 下线 `trainer-card-ghibli.css` / `social-ghibli.css` / `story-ghibli.css`；清理全部残余旧 CSS | 待排期 |

## 二、活体踩坑账本（Wave Retrospective Ledger）

每波完成后将新发现的真实工程/视觉陷阱追加到此处，并同步补进 CDP 自动化断言：

| 编号 | 来源波次 | 真实症状 | 根因 | 永久防线（不变量） |
| :--- | :--- | :--- | :--- | :--- |
| **PIT-01** | Wave 0 | 刷新后底栏下陷压扁 50%、公告字全扁、新背景未生效 | `server/app.ts` 对 `/assets/*` 发 `max-age=31536000, immutable`，重导图片未改名导致浏览器用旧图套新 bbox | Track A 所有导出图必须带 8 位 SHA-256 内容哈希文件名；CDP 强检 `allHashed === true` 且 `aspectDelta < 0.12` |
| **PIT-02** | Wave 0 | 底栏「健康上网公告」小字笔画扭曲发糊 | AI 放大无法保真 `11–14px` 中文汉字 | 所有 `≤14px` 玩家阅读文字必须擦空底图凹槽，改由 DOM 矢量字渲染并强检 `scrollWidth <= clientWidth` |
| **PIT-03** | Wave 0 | `:hover`/`:active`/`.is-active` 放大上浮与压感回弹全部失效 | CSS 级联中 `@keyframes`（含 `animation-play-state: paused` 与 `fill-mode: forwards/both`）优先级恒高于普通 `transform` | 交互形变外层容器严禁挂载动画；进场与呼吸下沉至内层子节点；CDP 强测悬停/按下 `getComputedStyle(el).transform` 变化 |
| **PIT-04** | Wave 0 | 拆分图标出现透明撕裂缝与底缘暗褐杂块 | 亮度阈值抠图误删深色边框并反吃暗底栏阴影；仅暗底预览掩盖孔洞 | 贴边图标使用 4× 超采样闭合轮廓掩膜；所有 RGBA 切片必过洋红 `#FF00FF`/纯白/深底三底色图 + `asset_report.py --require-alpha` |
| **PIT-05** | Wave 0 | 「桌面图标」展开气泡压住中央「开始 START」球 `53×106px` | 仅按视觉估算 `left` 偏移，未检相邻主按钮包围盒相交 | CDP 验收脚本对每个展开气泡/浮层自动计算与主 CTA 包围盒交集，必须为 `0` |
| **PIT-06** | Wave 0 | 开始球 1.55s 双拍心跳 + 16fps 闪电 + 铭牌跟着泡泡晃导致底栏焦躁 | 待机频率脱离背景呼吸节拍，且把固定铭牌与悬浮气泡合并成单图抖动 | 待机呼吸全屏对齐 `4.4s–4.8s`（铭牌稳固、仅气泡轻浮）；高频能量感留给 hover / 点击 / 战斗受击 |
| **PIT-07** | Wave 0 | 静态底图焊死的闪电在动态 Canvas 闪电下出现静止重影 | 提取层未剥离预烘培静态光效像素 | 凡改用 Canvas/CSS 实时渲染的光效，必须先从底图资产中干净剥离 |

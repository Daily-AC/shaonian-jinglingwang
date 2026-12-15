# 停服 Flash 宠物页游与童年 RPG 重制先例研究报告

> 本文保留过去 V2 试验的调研与提议。技术选型、画风、门禁及进度均限当时的试验，现行说明见[项目入口](../CLAUDE.md)。

> **调研日期**：2026-12-06  
> **服务目标**：《少年精灵王》（*Sinomon Master*, 2013, `960×560` Flash 页游）V2 深度重制（Wave 2 UI / 世界 / 战斗重建）  
> **技术栈约束**：React 19 + TypeScript + Vite + Canvas 2D + CSS + Web Audio API，`960×560` 逻辑画布，预生成 PNG + 抢救原版 RGBA 精灵 PNG + 双源验证原版 MP3 BGM  
> **合规与透明说明**：全程仅使用公开只读检索（`search_web` + `omnireach`）及项目本地归档，**零绕过**反爬/登录墙/403；文末第 5 节显式标注所有无法访问的平台与站点。

---

## 一、Executive Matrix：停服 Flash 页游复活的 4 条路线与本项目定位

纵观 2020 年 Flash 退场前后的国内外复活工程，先人走出的路线严格落在以下 4 个象限：

| 维度 | 路线 ① Ruffle / Flash 模拟 + 私服/代理 | 路线 ② SWF 解包 + 原生引擎重制 | 路线 ③ 无 SWF 的考古级净室 HTML5 重建 ★ | 路线 ④ 彻底现代化的 3D 重塑 / 精神续作 |
| :--- | :--- | :--- | :--- | :--- |
| **核心前提** | 保留完整原版 `.swf` 客户端与资源包 | 保留 `.swf` / `.fla` 可批量解包位图与动作 | **原始 SWF 与源码均已失传**，仅余截图/录屏/图床/攻略 | 持有 IP 版权与中大型商业研发团队 |
| **典型技术** | Ruffle (Rust→WASM) / Flash Projector + 本地代理或逆向私服 | FFDec 解包 + Unity / Godot / Phaser / GameMaker 重写 | TypeScript + Canvas 2D / WebGL / Phaser + 手绘/AI 重建资产 | Unity / Unreal 3D 开放世界或次世代手游 |
| **代表先例** | Flashpoint Archive、Neopets (2023+)、Moshi Online、`kose_seer` + 旧端 | Club Penguin (`wizguin/yukon`)、AQWorlds Infinity、`FVM-Reborn`、`Seer2-Restart-Lite` | **本项目《少年精灵王》V2**、B 站 `BV12XWp6BEMc` Demo、部分早停服小众同人 | 《奥比岛：梦想国度》《奥拉星》手游、《洛克王国：世界》《摩尔庄园》手游 |
| **还原度 / 上限** | 像素级原味，但锁死在旧分辨率、旧卡顿与 AS3 兼容风险中 | 兼顾原味与 60fps/跨端，可自由做 QoL 减负 | 轮廓/UI/节奏靠考据还原，**画面清晰度与手感上限远高于原版** | 画面跃升，但极易丢失原作轻松感与核心玩法灵魂 |
| **致命风险** | AS3 混淆/加密崩坏、文本 `undefined`、失去后端即停摆 | 逆向协议与拆解 Flash 嵌套元件工期极长（常年烂尾） | **“静态贴纸平移”+“AI 塑料味”+“现代 SaaS 界面违和感”** | 重度手游化/逼氪/996 日常引发老玩家口碑反噬 |
| **单机化适配** | 弱（多为离线静态快照或需本地起私服） | 中～强（可重写数值与存档） | **极强（零插件打开即玩、纯本地存档、可重构单机节奏）** | 弱（商业化强联网） |
| **对《少年精灵王》可行性** | ❌ 不可行（Wayback 仅存 ~10.6KB `Client.swf` 预加载壳） | ❌ 不可行（全网 0 份完整 SWF 归档） | ✅ **唯一可行且最契合** | ❌ 超出范围且背离 2D 厚描边童年记忆 |

> **我们的独特“半混合”优势**：虽然没有 SWF 运行时代码，但并非盲画——本项目已在 [`research/archive/`](full-site-archive-report.md) 抢救出 **210 张 0 水印原版透明 RGBA 精灵 PNG**（含 79 对原色+异色）、**31 张 NPC/馆主立绘（17/24 馆主）**、**40+ 张原生实机地图图**、**47 部 4399 活体 `1920×1120` MP4**（恰好 `960×560` 的 `2.0×`），以及 [`video-deep-archive.md`](video-deep-archive.md) 中 **2 首双源频谱交叉印证的原版 22kHz Flash MP3 BGM**（82s 双乐段场景曲 + 36.5s 战斗摇滚）。**关键挑战是让原版资产与 HD 重绘资产在描边、光影、动态上严丝合缝，避免拼贴割裂。**

---

## 二、六大领域先人案例深拆

### 2.1 《少年精灵王》自身的民间复刻尝试

1. **开源与归档现状（零 SWF、零公开源码仓）**  
   - GitHub / Gitee 检索 `"少年精灵王"` / `snjlw` **0 个有效复刻仓库**；Flashpoint Archive 与 Archive.org 均无完整 SWF 归档（Wayback 仅留存 `www.92jlw.com` 2013-04-17 首页与 `Client.swf?v=45/53/70/80` 约 10.6KB 预加载壳）。
   - 第三方下载站（如 `cr173` / `91danji` / `uc129` 等）流传的「少年精灵王单机版 / 手游 v1.24 APK」全为买量换皮包，**非原版移植**。
   - B 站怀旧视频评论区偶见个体宣称“免费复刻、高清重制了几张地图，试玩私我”（见本地 [`bili_replies_more.txt`](raw/bili_replies_more.txt) `[+6]`），但因缺乏公开仓库、动画管线繁重与业余时间有限，基本停留在私发早期切片。

2. **核心对照案例：B 站 `BV12XWp6BEMc`（`爱唠嗑的Rock` AI 辅助单机 Demo）**  
   - **档案**：[《时隔 12 年，我终于又玩到了少年精灵王？？？》](https://www.bilibili.com/video/BV12XWp6BEMc/)（2026-11-09 发布，125s，**9,251 播放 / 372 点赞 / 114 评论**；UP 自述“游戏小白，代码与美术由 AI 协助完成，计划复刻单机主线”）。
   - **对照实机联系表 [`sheet_rock_demo.jpg`](frames/v2/sheet_rock_demo.jpg) 的逐项拆解**：

   | 维度 | ✅ 他做对了什么（为何 1 个月近万播放） | ❌ 致命失真点（玩家一眼出戏 / 评论区吐槽） |
   | :--- | :--- | :--- |
   | **第一眼锚点** | 直接沿用 2013 7k7k 高饱和开屏图 + 居中 `开始 START` 球；底栏克制为仅 **4 个图标**（`新手指引/小屋/庄园/精灵`）配深棕金边斜切条 + 居中偏左罗盘 | 画面残留 `调试大厅 (F1)`、`F2 显示可行走区域` 等开发 UI；左上角缺圆形头像环，仅飘白字 `Lv` |
   | **大世界与移动** | 还原了卧室、扇贝镇、绿竹林、冰洞等标志性高饱和场景；对话窗采用暗棕红头像框 + 暖羊皮纸 `#E2B856` 文本区 | **主角完全没有走路动画（静态贴图平移）**——被评论区高赞直接拷问“原本就没走路动画还是缺素材？”；AI 重绘扇贝镇公路线轻微变形、汽车变黄（原版冷知识是“唯一一辆粉红小车”） |
   | **战斗舞台** | 原地压暗真实地图背景 + 右下六边形按钮 + `流水之力` 蓝色光束投射特效；复用 **86 只** 真实原版图鉴精灵 | **缺少地形浮空圆台**（`烈波王` 直接悬在道馆地毯上，无接触阴影）；无 `VS` 条、无训练师登台放话、无 `轮到你啦！` 横幅、无 `20` 秒倒计时、无 **`1.3×` 镜头推进** |
   | **技能卡与血条** | 暗褐金边外框轮廓对味 | 技能卡是**暗灰橄榄色**（缺高饱和属性糖果色、`18°` 倾斜度与 `强` 角标）；顶部血条缩在角落，丢失标志性 **双 `32°` 内斜切梯形 + 中央天气槽**；伤害数字（`5`、`88`）为单层像素字，缺 `克制/微弱` 艺术字前缀与白闪拖尾 |
   | **停更风险信号** | 情怀真诚，呼吁评论区补充原版资料 | 简介写“平时比较忙，有内容就更新”——**单人手搓完整 MMO 主线 + 缺数据驱动管线**是民间复刻最常见的中途停更诱因 |

---

### 2.2 国内经典 Flash 宠物与童年页游复活路线

| 原作 IP | 代表项目 / 官方动作 | 路线 | 可验证亮点与工程借鉴 | 玩家差评 / 教训 |
| :--- | :--- | :---: | :--- | :--- |
| **《赛尔号》** | [`BaiSugar/kose_seer`](https://github.com/BaiSugar/kose_seer)（63★, TS 服务端）<br>[`SeerAPI/seerapi`](https://github.com/SeerAPI/seerapi)（16★, 数据 API）<br>[`median-dxz/seerh5-assistant`](https://github.com/median-dxz/seerh5-assistant)（91★, 归档）<br>官方 H5 互通版 | ①/② | **`SeerAPI` 数据真源分离范式**：把 Flash/H5/Unity 三端庞大的精灵、技能、道具解析为统一 JSON / OpenAPI；`kose_seer` 用异步事件流处理原版单请求多响应包（Multi-Response） | 官方 H5/经典版在 TapTap 饱受诟病：**数值极度膨胀、日常如上班（“没脚本活不了”）、机制臃肿劝退 98% 新人**、移动端闪退卡顿 |
| **《约瑟传说》（赛尔号 2）** | [`arcadia-eternity/arcadia-eternity`](https://github.com/arcadia-eternity/arcadia-eternity)（16★, TS/Vue 战斗模拟）<br>[`Brady29655751/Seer2-Restart-Lite`](https://github.com/Brady29655751/Seer2-Restart-Lite)（42★, Unity 单机同人） | ② | **先攻克最小可玩核心**：`arcadia-eternity` 专注纯回合制战斗模拟器（类 Showdown）；`Seer2-Restart-Lite` 走本地存档单机重启，**坦然做平衡性修正与适度自制内容**而非盲目复刻数值崩坏 | 仅靠私人改服登录器分发门槛高、版本碎片化 |
| **《洛克王国》** | [`yuzeis/Roco-Kingdom-Protocol-Parser`](https://github.com/yuzeis/Roco-Kingdom-Protocol-Parser)（72★）<br>[`myouo/rocoarena`](https://github.com/myouo/rocoarena)（7★, C++ 模拟战）<br>[`AofeiLi-code/rocom-data`](https://github.com/AofeiLi-code/rocom-data)（53★）<br>官方 H5 /《洛克王国：世界》 | ①/②/④ | 社区从协议解析（`0x1002` 等）与 BWIKI 结构化爬虫两路并进，先建资料库与模拟对战 | 原页游后期秒杀机制与氪金神宠泛滥；《世界》3D 化引发老玩家担忧“丢掉回合制精髓、沦为逼氪开放世界二游” |
| **《摩尔庄园》** | [`moleworld-dev/MoleWorld-5.5.0-touchHLE-offline`](https://github.com/moleworld-dev/MoleWorld-5.5.0-touchHLE-offline)（90★）<br>[`MyApril15/Moles-World`](https://github.com/MyApril15/Moles-World)（9★）<br>2021 官方 3D 手游 | ①/④ | `touchHLE` 另辟蹊径：用开源早期 iOS 模拟器离线复活 2015 年停运的 2D 移动版（证明老游戏只要运行环境稳定 + 去联网校验即可重生） | **2021 手游成经典反面案例**：首日“爷青回”爆红 → 评分腰斩；玩家痛批**“把养老游戏做成 996 打工”**、NPC 强制连轴转、BUG 事故、3D 移动与钓鱼手感僵硬 |
| **《美食大战老鼠》** | [`Spring-SG/FVM-Reborn`](https://github.com/Spring-SG/FVM-Reborn)（**284★**, GameMaker）<br>B 站美味岛重置 [`BV15E8MzMEnn`](https://www.bilibili.com/video/BV15E8MzMEnn/) | ② | **国内民间重写高赞标杆**：简介直指人心——*“旨在回归塔防初衷，优化不合理的游戏体验”*，砍掉逼氪强化，专注核心策略乐趣 | 官方竞技版 H5 虽保住情怀，仍被商业抽卡稀释 |
| **《奥拉星》《奥比岛》《西普大陆》《造梦西游》《功夫派》《热血精灵派》** | 官方手游化 + 奥拉星民间怀旧服 [`BV1zH3gzMEFB`](https://www.bilibili.com/video/BV1zH3gzMEFB/) | ①/②/④ | 《奥比岛：梦想国度》与《奥拉星》手游成功把 IP 3D 化破圈；《造梦无双》整合 1–5 代精华；《西普大陆》保留 2D 捉宠神韵做高清重绘 | 商业 3D 化代价是老页游原味大改；体量庞大的《热血精灵派》（九宫格多宠阵型）民间几乎无人能独立从零重做，只能靠私服+旧端 |
| **跨游戏抢救联盟** | [**留住童年计划 Keep61.com**](http://keep61.com/) | 归档 | 趁游戏仍可访问时提供代理收集页，玩家正常游玩即自动归档 HTTP 静态资源（覆盖赛尔号/摩尔庄园/功夫派/约瑟传说/小花仙/热血精灵派） | **历史遗憾**：《少年精灵王》早在 2014-09 停更、2014–2016 停服，错过了 2020 Flash 退役抢救窗口 |

---

### 2.3 海外经典停服 Flash / 儿童 MMO 页游复活教训

1. ***Club Penguin*：原生 HTML5 重写 vs Ruffle 模拟**  
   - Flash 停服后，社区产出开源 HTML5 客户端 [`wizguin/yukon`](https://github.com/wizguin/yukon)（141★, **Phaser 3** + Webpack）及配套服务端 [`wizguin/yukon-server`](https://github.com/wizguin/yukon-server/)（50★, Node.js + Socket.IO + MySQL），支撑了 *Club Penguin Legacy*（[play.cplegacy.com](https://play.cplegacy.com/)）等零插件现代网页版。
   - **启示**：相比 Ruffle 模拟，**原生 HTML5/JS 客户端在帧率、移动端/现代浏览器兼容性、稳定性上全面胜出**，但代价是逆向与补齐功能极其耗时（需警惕范围蔓延）。

2. ***Neopets*：最著名的“半吊子 HTML5 迁移”反面教材**  
   - 依据 [Jellyneo Flash 停更追踪](https://www.jellyneo.net/?go=end_of_flash_support)、[Neopets 官方 2023 Ruffle 公告](https://portal.neopets.com/news/sept23-flashgames) 与 [开发日志](https://portal.neopets.com/news/neopets-dev-log-0514) 及 `search_web` 汇总的 Reddit `r/neopets` 长期反馈，Neopets 最初承诺全面原生 HTML5 化，却因成本失控拖延数年，被迫在 2023 年引入 Ruffle 补救，引发五大社区反弹：
     1. **半新不旧的“视觉鞭打效应”（UI Whiplash）**：部分页面是现代响应式卡片，点下一步突然跳回 2000 年代经典页；**连同一按钮（如点击 Neopoints 余额）在新旧页跳转目标都不一致**！
     2. **“放大版手机 App”硬塞给桌面玩家**：大圆角、巨留白、低密度的移动端卡片设计毁掉了桌面页游的紧凑精致与年代韵味，被老玩家骂“既丢了情怀，在手机上也不好用”。
     3. **功能倒退（隐藏关键状态）**：旧页一眼可见的宠物生病名称、在线好友栏被藏进深层下拉菜单。
     4. **过早强删“返回经典版”**（如国家银行页改版后取消旧版入口）。
     5. **优先级错位**：核心小游戏长期故障（Ruffle 初期 AS3 文本 `undefined`、分数无法提交），却优先更新付费 NC Mall 商城。
   - **直接警示**：我们 V2 必须**全站统一 2013 Flash 斜切金属视觉语言**，绝不留下“一半 2013 卡通框、一半现代暗色 SaaS 卡片”的混血割裂界面！

3. ***AQWorlds Infinity*：Flash 矢量转 GPU 引擎与“80/20 口号”**  
   - Artix Entertainment 将 15 年老 Flash MMO 迁往 Unity（[Infinity OLD vs NEW](https://aq2d.com/posts/new_vs_old/)、[Monster Making 101](https://aq2d.com/posts/monster_making_101/)）：Flash 允许矢量元件无限嵌套且各带独立时间轴，无法自动翻译为 GPU 引擎；团队必须拆件、重设轴心（pivot）、烘焙为 2 的幂次位图精灵表（512²–2048²），再做分件层级/蒙皮骨骼重 K 帧。
   - 核心美术原则（2025-01）：**`"80% the same, +20% better"`**（有时“少改即是多”——保留老玩家一眼认出的轮廓和气质，只做 20% 的“Glow up”高清提纯）。

4. ***Flashpoint Archive* / *Toontown Rewritten* / *Moshi Monsters***  
   - [**Flashpoint Archive**](https://flashpointarchive.org/)（[Other Efforts](https://flashpointarchive.org/datahub/Other_Efforts)）：用**本地 HTTP 代理**拦截 Flash 客户端的外网请求，喂回预抓静态包（单机化快照，但 MMO 社交/动态进度丧失）。
   - [**Toontown Rewritten**](https://www.toontownrewritten.com/)（[`github.com/toontownrewritten`](https://github.com/toontownrewritten)）：通过协议逆向净室重写 Python/Panda3D 服务端 + 客户端指向补丁。
   - [**Moshi Online**](https://www.moshionline.net/)：桌面客户端 + [2023-12 起支持 Ruffle 扩展](https://moshionline.net/blog/updates/about-playing-with-the-web-extension-ruffle)；而同类项目 *Moshi Rewritten* [已于 2025-07 宣告关停](https://www.virtualpetlist.com/threads/moshi-rewritten-is-closing-down.3854/)——印证**无需常驻服务器的纯静态单机网页版才是抗关停、最长寿的保存形态**！

---

### 2.4 独立/开源网页捉宠 RPG 与高清重制黄金法则

1. ***PokéRogue***（[`pagefaultgames/pokerogue`](https://github.com/pagefaultgames/pokerogue)，**5,964★**，Phaser 3）  
   - 凭什么在浏览器引爆全网？`search_web` 综合分析指向 **4 个极致体验**：
     - **零门槛 URL 即玩**：发一个链接 2 秒进战斗，绕过安装器/模拟器劝退。
     - **尊重时间的快节奏**：提供**动画倍速 / 即时文本推进 / 极短转场**，把枯燥杂兵战压缩到秒级，把时间留给高策略 BOSS/道馆战。
     - **键盘+鼠标双肌肉记忆**：网格化扁平菜单 + 顺手快捷键，无需翻多层子菜单。
     - **防疲劳循环音频**：怀旧旋律 + 干净无缝循环，连续玩数小时不刺耳、无切歌卡顿。

2. ***Pokémon Showdown***（[`smogon/pokemon-showdown`](https://github.com/smogon/pokemon-showdown)，**5,791★**；模块化版 [`pkmn/ps`](https://github.com/pkmn/ps/tree/main)）  
   - **最值得我们直接抄作业的工程架构**：决定论战斗模拟器（`sim/`）不直接操作 DOM/Canvas，而是吐出**原子事件流**（管道符协议，如 `|move|P1a|Spark|P2a` → `|damage|P2a|45/100` → `|-supereffective|P2a`）。
   - 客户端只维护一条 **线性异步动画队列 `battle.stepQueue`**：逐条消费事件、驱动粒子/音效/血条插值。
   - **一石四鸟**：① 彻底根治音效、飘字、血条重叠错乱；② **`1× / 2×` 倍速**只需缩放每步 `durationMs`；③ **点击快进/跳过当前步**极易实现；④ 天然获得**确定性战报日志、Bug 复现录像**与未来联机 PvP 扩展接口。

3. ***Tuxemon* / *OpenRA* / *PokeMMO* / *Pokémon Essentials***  
   - [`Tuxemon/tuxemon`](https://github.com/Tuxemon/tuxemon)（1,202★）与 [`OpenRA/OpenRA`](https://github.com/OpenRA/OpenRA/)（**17,936★**）：严格**数据驱动（JSON/YAML + 标准地图格式）**，引擎只做规则解释器；对比 *Pokémon Essentials* 的单体全局变量耦合（后期改联机必须靠代理钩子拦截）。
   - *PokeMMO*（通过 ROM 挂载）：**VFS（虚拟文件系统）资产抽象层**将核心逻辑与外部素材解耦——为我们未来挂载真 SWF 解包资产或高/低清素材包留好接口。

4. ***Coromon* / *Cassette Beasts* / *Monster Sanctuary*（现代独立捉宠 QoL）**  
   - **战斗内透明克制提示**（无需切出去查 Wiki——《少年精灵王》原版 **技能卡+换宠栏双挂 `强` 徽标** 在 2013 年就已超前做到这一点！）。
   - **已学技能库自由装配（*Coromon*）**：告别“永久遗忘旧招”的不可逆焦虑，让孩子敢放心试招。
   - **后备共享经验（*Monster Sanctuary*）**：彻底消除低级替补刷级苦工，鼓励围绕道馆/Boss 换阵策略。
   - **细粒度体验开关**：如动画速度、震屏开关、难度微调，让轻度怀旧党与硬核党各取所需。

5. **老游戏高清重制的“记忆滤镜”黄金法则**  
   - ***Diablo II: Resurrected***（[GDC Vault `1027883`](https://gdcvault.com/play/1027883/-Diablo-2-Resurrected-The)）：Vicarious Visions 著名的 **“70/30 法则”**——**70%** 严守原版轮廓、比例、色彩分区与 **眯眼测试（squint-test）**；仅 **30%** 加入现代光影、材质与环境细节（例如掉落物压弯草叶）。*玩家想要的不是字面上的糊像素，而是“他们大脑记忆里当年以为看到的鲜亮画面”！*
   - ***The Legend of Zelda: Link's Awakening (2019)***（[任天堂开发者幕后](https://zelda.nintendo.com/links-awakening/blog/director-yoshiki-haruhana/)）：用微缩玩具箱（diorama）光影呈现鲜亮童年记忆，**严格保留 1993 格子拓扑**；只消灭**硬件时代遗留的机械摩擦**（如 GB 双键时代被迫反复进背包换鞋/剑/盾），不动核心解谜乐趣。
   - ***OpenRCT2***（[`OpenRCT2/OpenRCT2`](https://github.com/OpenRCT2/OpenRCT2)）& *OpenTTD*：**“Bugs as Features” 可选开关哲学**——把老玩家津津乐道的良性 Bug 做成**可切换选项**（对《少年精灵王》来说，就是 **2013-12 实机著名的 `213年` 日期缺零 Bug** 与 **梦幻之塔 F5 刷新重打**！）；并把隐形数值可视化。

---

### 2.5 无 FLA/SWF 时的 2D 动画与“去平移贴图 / 去 AI 味”工程实践

#### A. 行走与待机：为何 `Paper Mario` 与 `Pokémon BW` 不像 PPT？
- ***Paper Mario*（2D 分件骨骼补间）**：平滑高帧率、轮廓一致，但纯线性补间极易变成“僵硬纸偶”。解法是 **在关键帧做夸张的 Squash & Stretch（压扁/拉伸）+ 非线性弹性缓动**。
- ***Pokémon Black & White*（逐帧像素 + 引擎实时网格变形）**：靠体积守恒呼吸与微妙“不完美抖动”制造动物活体感。
- **对《少年精灵王》的最优解**：[`video-deep-archive.md`](video-deep-archive.md) 实测原版主角走路周期 **`~0.60s`（4 关键态：左跨-并拢-右跨-并拢）**，且只需 **2 套斜向美术（正斜 3/4 + 背斜 3/4）水平镜像** 即可覆盖 4 斜向！配 **触地帧脚底尘土/草屑/雪印 + 单光源椭圆接地阴影 + 随机相位体积守恒呼吸**，成本低 50%、观感立甩平移贴图十条街。

#### B. 战斗打击感教科书：*Darkest Dungeon* 的“1 张关键图打出炸裂重击”配方
Red Hook 动画师 Brooks Gordon（[ArtStation 作品说明](https://brx.artstation.com/projects/VAVxX)）与创意总监 Chris Bourassa（[GDC `1023424`](https://www.gdcvault.com/play/1023424/A-Torch-in-the-Dark)、[Game Developer 访谈](https://www.gamedeveloper.com/art/creating-terrifying-memorable-2d-monsters)）揭示了**无需 24 帧手绘逐帧动画也能做出顶级 2D 回合制打击感**的秘密——*刻意拒绝顺滑轻飘的补间（"fluffy tweens"），改用漫画分镜式硬切定格*：

1. **极短蓄力预备（Anticipation, ~180–260ms）**：向后微压下蹲，制造力量压缩感。
2. **硬切高张力单帧攻击姿态（Single-Frame Impact Pose）**：待机用轻呼吸，出手瞬间**直接切到 1 张夸张的前冲/挥爪/飞踢关键帧**（不画多余过渡帧，反而更有漫画爆发力！）。
3. **背景曝光骤降 + 径向暗角聚焦（Vignette & Value Crush）**：命中瞬间把战斗背景亮度/饱和度瞬间压暗一层并拉出深色四周暗角，**把攻防双方像漫画特写格一样孤立到视觉最前景**！
4. **镜头暴力推近 + 微倾角（Dynamic Camera Punch）**：原版《少年精灵王》近战本就有 **`1.30–1.35×` 推镜锁定受击台**；叠加 **`±1.2°–1.8°` 瞬时微倾角** 与冲击后弹性回正，张力倍增。
5. **命中顿帧（Hitstop / Freeze-Frame）**：连接瞬间全画面短暂静止（普攻 `50ms` / 克制 `95ms` / 暴击或大招 `140–170ms`），欺骗大脑感知物理阻力与重量。
6. **受击定格 + 白/色闪 + 衰减震屏 + 血条延迟白条**：受击精灵切独立受击/残血低伏态并后退位移，叠加 `1–2` 帧纯白/属性色高光闪，血条先掉实色再拖尾缓降白黄条。
7. **低频冲击音效锚定**：命中顿帧**第 1 帧**同步触发短促低频闷拳 + 属性高频脆响（克制/暴击额外叠一层高音爆裂）。

#### C. AI 资产“去 AI 味 / 去拼贴感” 6 条独立开发共识
当项目同时使用 **AI 生成高清图** 与 **210 张原版 7k7k RGBA 精灵** 时，最容易出现 *Neopets* 式的画风割裂与“塑料 AI 感”（过度喷枪渐变、无逻辑微纹理、光源打架、边缘发虚）：
1. **硬边赛璐璐去喷枪**：Prompt 强制平涂色块与硬边缘阴影；对过度平滑的 AI 图可做轻量后处理量化/锐化。
2. **表图同批生成（Sheet Generation）**：同系列图标/序列帧在**同一张画布网格内一次生成**再脚本切片，利用共享上下文锁死线宽与笔触（我们 [`sheet_v2_ui_icons.jpg`](sheet_v2_ui_icons.jpg) 正是此思路）。
3. **统一 `#1B0904` 粗黑外描边后处理**：AI 精灵与原版精灵缩放比例不一时，线宽会忽粗忽细——在 Canvas/构建脚本中通过轻量外描边归一化（`2–3px` 深棕黑 `#1B0904`）把不同来源的精灵“粘”进同一部动画片。
4. **剥离烘焙地面影 → 统一引擎接触影**：严禁保留 AI 自带的乱向地板阴影；统一由 Canvas 按**单一全局光源方向**在脚底 `(cx, footY)` 绘制半透明深褐/深绿椭圆接触影（漂浮系高度越高阴影越小越淡）。
5. **全局轻量调色（Color Grade / Tint）**：在大世界/战斗 Canvas 顶层叠极淡的统一环境氛围色（如晴天 `rgba(255,244,210,0.04)` `soft-light`，暗夜/冰洞微蓝），瞬间消除不同资产色温打架。
6. **严禁现代 SaaS 毛玻璃**：`backdrop-filter: blur()` + 细 `1px` 灰边 + 极简线性图标会瞬间把 2013 手绘页游打回“AI 做的后台面板”。

---

### 2.6 MMO 页游改“单机可通关重制版”的节奏陷阱与改造公式

商业页游与单机 RPG 的底层契约**完全相反**：页游通过**人为拉长时间**变现耐心，单机通过**尊重时间**交付弧线。先人验证了两条对称的死路：

```text
  ❌ 左悬崖：照搬页游 996 拖时长                  ✅ 黄金单机弧线                   ❌ 右悬崖：私服“一键满级”
  （赛尔号H5 / 摩尔庄园手游差评）               （10–25h 完整成长闭环）            （私服单机 5 分钟弃坑陷阱）
  ├────────────────────────────┼────────────────────────────┼────────────────────────────┤
  日历锁/周末限定/10分钟罚站/      收益 3–5× 加速 + 里程碑门控       开局 V12 / 一键满级 / 回忆直通车
  重度体力卡点/0.1% 抽卡逼肝       + 保留仪式感砍掉干等              → 延迟满足归零 → 暴露数值空洞
```

- **商业离线改造双标杆**：
  - ***Mega Man X DiVE Offline***（Capcom, 2023 — [GameIndustry 评测](https://www.gameindustry.com/reviews/game-review/diving-into-the-rebalanced-pc-version-of-mega-man-x-dive-offline/)、[Natalie.TF 深度评测](https://natalie.tf/2023/10/11/mega-man-x-dive-offline-review/)）：拔掉抽卡与体力后，**大幅上调资源倍率**并将卡池改为游戏内货币商店；**最关键的设计**：防止玩家开局直接买 S 级终局角色秒杀全图，**把强力角色/武器锁在主线章节里程碑后**！同时其反面教训也很清晰——原手游把地图切碎成大量 2 分钟微关卡，连续单机游玩易显得零碎重复。
  - ***Animal Crossing: Pocket Camp Complete***（Nintendo, 2024-12 — [The Verge 评测](https://www.theverge.com/2024/12/3/24312047/animal-crossing-pocket-camp-complete-review-microtransactions)）：去掉微交易与 FOMO 红点后，心理契约从*“今天重置前我必须打卡什么？”*回归*“我现在想在这个世界玩什么？”*，口碑大幅回暖。

- **验证有效的 5 条单机化改造公式**：
  1. **加速但不跳步**：把当年数月的练级压缩进 **10–20 小时**完整通关曲线（收益 `3–5×` + 后备共享经验），**坚决不在主入口放“一键满级/直通车”破坏延迟满足**。
  2. **里程碑替代日历与钱包**：五皇冠突破、超进化晶核、神兽夏鲁鲁、VIP 乐园功能一律挂钩**道馆勋章 / 主线章节**解锁，不靠氪金、不靠低概率 RNG，也不开局白送。
  3. **把“真实时间门禁”改成“短周期/可控开关”**：原版生态区一/二“仅周末开放”、18 号公路“一三五/二四六轮换”、12:00 限时活动 → 改为**通关对应城镇解锁 + 可手动切换/短游戏日轮换**，既保留“撞见稀有”的惊喜，又不逼玩家等周六。
  4. **保留仪式感，砍掉干等**：15 号公路泡温泉必须保留**头顶小黄鸭 + 冒泡台词**的治愈感，但砍掉“10 分钟真罚站”（改为 `15s` 快泡拿满经验 + 可选挂机听歌模式）；精灵治疗保留 6 球叮咚声但全程 `< 1.8s`。
  5. **用“收集 + 词条/异色 + 策略 + 剧情”替代真人攀比**：单机没法靠战力榜炫耀，必须强化 **79 对原色/异色五皇冠图鉴收集、彩虹脚环、双阵营（光照会 vs 极英团）哲学叙事**与道馆克制换阵乐趣。

---

## 三、Top 10 毁掉童年重制的致命坑 vs Top 10 最高性价比技法

> 针对本项目精确技术栈（`React 19 + Canvas 2D + CSS + Web Audio + 960×560 + PNG 精灵 + 原版 MP3 BGM`）按 **体验收益 / 工程成本** 排序。

### ❌ Top 10 毁掉童年重制的致命坑

| # | 致命坑 | 典型反面案例 | 为何立刻劝退老玩家 |
|---:|---|---|---|
| **1** | **静态贴图平移（零步态动画）** | `BV12XWp6BEMc` Demo | 第一秒就被看出是“半成品 PPT”，摧毁童年动画片滤镜 |
| **2** | **半新不旧的 UI 混血割裂** | *Neopets* HTML5 迁移 | 一半卡通斜切、一半现代暗色 SaaS 圆角毛玻璃，产生强烈违和感 |
| **3** | **主流程塞满“元叙事 / 考据黑话”** | 多数粉丝博物馆式项目 | 把玩家不断踢出趣丸岛世界（如满屏写“7k7k 停服/AI 复刻/估算种族值”） |
| **4** | **私服式“一键满级 / 回忆直通车”** | 各类页游一键端私服 | 5 分钟爽完后目标归零，暴露底层回合数值空洞，立刻关闭网页 |
| **5** | **照搬页游 996 日常与时间锁** | *摩尔庄园手游* / *赛尔号 H5* | 体力卡死、周末限定、10 分钟干等、满屏红点把怀旧变成上班 |
| **6** | **战斗无站台、无阴影、无推镜** | `BV12XWp6BEMc` 战斗页 | 精灵像贴纸浮在透视地板上，固定镜头互飘数字毫无打击感 |
| **7** | **音画状态紧耦合导致重叠错乱** | 未做动画队列的 Web 回合游戏 | 连点技能时伤害先扣、音效齐响、飘字叠成一团，且无法做倍速 |
| **8** | **把多个无关功能焊成“大乱炖 Tab 后台”** | 成人 ERP 式同人菜单 | 超过 9 岁儿童 3–4 组块工作记忆，破坏“找谁在哪儿”的空间记忆 |
| **9** | **混合资产线宽/光源/色温打架** | 未做后处理的 AI 2D 独立游戏 | 喷枪 AI 图 + 锐利矢量原图同屏 + 乱向烘焙影 = 浓烈“塑料拼贴味” |
| **10** | **砍掉童年“脑内开关”仪式感** | 过度极简化的换皮重制 | 缺原版 BGM、缺 `VS` 条与 `轮到你啦！`、缺残血低伏立绘、缺三角球标 |

### ✅ Top 10 最高性价比技法（针对当前技术栈）

| # | 高性价比技法 | 先例来源 | 成本 | 体验收益 |
|---:|---|---|:---:|:---:|
| **1** | **双源验证原版 MP3 BGM 无缝循环 + 场景/战斗平滑交叉淡化** | 本项目音频考古 + *PokéRogue* | 极低 | **★★★★★**（0.5 秒触发童年记忆开关） |
| **2** | **Showdown 式 `stepQueue` 线性事件动画队列** | *Pokémon Showdown* | 低–中 | **★★★★★**（根治音画错乱 + 解锁倍速/快进/回放） |
| **3** | ***Darkest Dungeon* 单帧攻击冲击套餐**（关键帧 + 暗角压暗 + `1.3×` 推镜 + 微倾 + Hitstop + 白闪 + 延迟血条 + 低频音效） | *Darkest Dungeon* + 原版实机 | 低–中 | **★★★★★**（无需 24 帧动画打出顶级打击感） |
| **4** | **`1× / 2×` 战斗倍速 + 点击跳步 + 键盘快捷键（`1–4`/`Space`/`Esc`）** | *PokéRogue* | 极低 | **★★★★★**（杂兵战不磨叽，大人小孩都爽） |
| **5** | **主角 2 套斜向 4 帧步态（镜像得 4 向）+ 触地尘土 + 停步微压** | 原版 `0.60s` 连拍实测 | 中 | **★★★★★**（彻底终结纸片平移吐槽） |
| **6** | **统一资产“粘合剂”**（构建期外描边归一化 `#1B0904` + 剥离 AI 地板影 + 统一单向接触影 + 微弱暖色全局 Tint） | 独立游戏去 AI 味共识 | 低 | **★★★★☆**（原版 210 PNG 与 AI 图无缝融合） |
| **7** | **独立残血低伏立绘 (`_hurt.png`) + KO 晕倒态** | 原版实机（玩家 `+66` 赞回忆） | 中 | **★★★★★**（全网独一份情绪杀手锏） |
| **8** | **“一屏一件事” 2013 斜切金属 UI + `70/30` 眯眼测试** | *D2R* + *AQW Infinity* + 原版 2013 | 中 | **★★★★★**（零 SaaS 味、9 岁孩子 1 秒看懂） |
| **9** | **里程碑门控单机经济（3–5× 压缩 + 后备共享 EXP + 技能库自由换招）** | *X DiVE Offline* + *Coromon* | 低 | **★★★★☆**（避开左右双悬崖，稳住 15h 爽感） |
| **10** | **“Bugs as Features” 怀旧彩蛋开关（`213年` 日期缺零 + 22kHz 复古滤波 + F5 重打）** | *OpenRCT2* | 极低 | **★★★★☆**（零侵入讨好核心老粉，会心一笑） |

---

## 四、V2 Wave 2 立即落地行动清单

> 已对照本地 [`game-design-methodology.md`](game-design-methodology.md) 与 [`ux-audit-v1.md`](ux-audit-v1.md) 逐项交叉去重，显式标注 **`[新增]`（原 V2 计划尚未覆盖的先例增量）** 与 **`[强化]`（原计划已有，先例提供更优参数/做法）**。

### A. `Must-do right now in V2 Wave 2`（高杠杆、契合当前重建）

1. **`[新增]` 战斗引擎与表现层解耦为 `stepQueue` 线性事件队列**（`src/engine/core.ts` → `BattleStage.tsx`）  
   - 效仿 *Pokémon Showdown*：单回合结算先吐出有序原子事件数组（`banner` → `windup` → `lunge` → `vfx` → `damage` → `effectiveness` → `status` → `faint` → `exp`），UI 层用统一 `async` 播放指针逐条执行；彻底消灭 `setTimeout` 嵌套竞态与音画重叠。
2. **`[新增]` 战斗 `1× / 2×` 倍速按钮 + 点击快进 + 完整键盘肌肉记忆**（`BattleStage.tsx`）  
   - 效仿 *PokéRogue*：借助 `stepQueue`，在战斗右上/底角加极简 `1× / 2×` 胶囊，直接缩放所有步长耗时；支持 `1–4` 选招、`Space/Enter` 推进战报/对话、`Esc` 返回主面板。
3. **`[新增]` *Darkest Dungeon* 式「暗角压暗 + 微倾角 + 单帧攻击关键帧」冲击层**（`BattleStage.tsx`）  
   - 在已有 `1.3×` 推镜与 `Hitstop` 基础上，新增：① 命中瞬间叠加 **径向暗角与背景压暗（Exposure drop `~0.42`）** 孤立攻防精灵；② 镜头加 **`±1.5°` 瞬时微倾角** 回弹；③ 为 T0 主宠/核心王牌补 **1 张夸张前冲/大招关键帧（`_atk.png`）**，出手硬切定格（不加拖泥带水的慢补间），配白/属性高光闪 + 延迟白黄血条。
4. **`[新增]` 混合资产构建期“去 AI 味粘合管线”**（`scripts/` + `WorldStage.tsx` / `BattleStage.tsx`）  
   - 写一个 Python PIL 批检/后处理脚本统一校对 **原版 210 张 RGBA 精灵** 与 **AI 重绘精灵**：裁切透明边对齐脚底基线 `footY`、统一视觉分辨率与 `#1B0904` 外描边粗细、检测并清除残留烘焙阴影；运行时由 Canvas 统一绘制**单向光源椭圆接触影** + 全屏极淡环境调色 Tint。
5. **`[新增]` `70/30` 眯眼一致性门禁 + 零 *Neopets* 混血检查**（`tokens.css` / `game.css` / 验收脚本）  
   - 全站禁止 `backdrop-filter` 现代 SaaS 毛玻璃卡片与 2013 斜切金属框混用；每个 Wave-2 关键界面截图缩小到 25% 与 `research/refs/` 原图并排做 **3 秒眯眼测试**（验证色块、轮廓、主角占比、HUD 肌肉记忆）。
6. **`[新增]` 原版双源 MP3 BGM 无缝循环点裁剪 + 场景/战斗交叉淡化**（`src/engine/audio.ts`）  
   - 直接接入 [`ORIG_BGM_overworld_BV1VL411H7Qy_82s.mp3`](audio/v2/ORIG_BGM_overworld_BV1VL411H7Qy_82s.mp3)（A/B 双乐段可按野外/城镇分切！）与 [`ORIG_BGM_battle_BV1qs4y1M7iy_36s.mp3`](audio/v2/ORIG_BGM_battle_BV1qs4y1M7iy_36s.mp3)，用 Web Audio `loopStart/loopEnd` 精确零交叉点循环 + `350ms` `linearRampToValueAtTime` 淡入淡出，消除停顿咔哒声。
7. **`[新增]` `OpenRCT2` 式「童年彩蛋开关」收入设置页**（`save.ts` + Settings）  
   - 无侵入默认关闭（或轻度彩蛋）：① **经典 `213年` 日期缺零彩蛋**（呼应 2013-12 实机著名 Bug）；② **2013 怀旧 11kHz Flash 低通音质滤镜**（Web Audio `BiquadFilterNode`）；③ **梦幻之塔 `F5` 重试保护**；④ 震屏减弱（舒适度开关）。
8. **`[新增]` 限时/周末内容的单机可控轮换 + 里程碑防破局锁**（`world.ts` + `core.ts`）  
   - 效仿 *Mega Man X DiVE Offline*：生态区一/二（绿竹林/冰洞）与 18 号公路稀有轮换不再卡真实星期几，改为**击败前置道馆后解锁 + 告示牌一键切换班次/短周期刷新**；五皇冠胶囊与超进化晶核严格锁在勋章里程碑后，杜绝前期买穿难度曲线。
9. **`[强化]` 步态精灵表用「2 套斜向 × 4 帧 + 镜像」对齐原版 `0.60s` 周期**（`WorldStage.tsx`）  
   - 斜向步态和镜像属于当时的实现提议。录像只能确认九格加载条的局部填充，不能确定绘制方式，参见[开局影像复核](first-catch-evidence.md)。
10. **`[强化]` 战斗开场仪式感三件套 + 已学技能无痛重装**（`BattleStage.tsx` + `SkillAwakenModal`）  
    - 补齐 `BV12XWp6BEMc` 缺失的 **`VS` 双色速度线读条 → 训练师登台放话抛球 → `轮到你啦！` 1.0s 横扫 + `20` 倒计时**；强化 *Coromon* 式“已学技能永久保留可随时替换”，杜绝儿童误删招牌技。
11. **`[强化]` 补齐原版第 4 态：KO 晕倒 / 残血双态 + `强` 徽标双处直显**（`BattleStage.tsx`）  
    - 除 `≤ 30%` 独立 `_hurt.png` 喘息外，依据 4399 高清实录补 `0 HP` 俯身晕倒短停再收回；技能卡与 6 槽换宠栏**双处挂 `强` 徽标**，彻底免背属性表。

### B. `Optional future stretch (V3)`（明确延后，不阻塞 Wave 2）

1. **2D 骨骼分件动画（Spine / DragonBones / PixiJS Mesh）**：将高人气精灵（三主宠、神兽、馆主王牌）按原版 Flash 工艺拆分为头/耳/翼/尾/躯干独立部件做周期物理摆动。
2. **VFS 资产挂载层 + Ruffle/SWF 外部包兼容槽位**：效仿 *PokeMMO* / *OpenRA*，保持 `src/data/` 纯 JSON/TS Schema 解耦；若未来玩家硬盘或 *Keep61* 式归档意外挖出原版 `.swf` 资源包，可在不改核心逻辑的前提下挂载本地资源包。
3. **WebSocket 双人 PvP（王者之战 10s 倒计时）**：直接复用 Wave 2 落地的 `stepQueue` 事件协议，像 *Pokémon Showdown* 一样把 `core.ts` 移至 Node/TS 权威服务端即可零重写拓展联机对战。
4. **确定性战斗录像导出 / 分享与社区 Mod**：基于随机种子 + 指令序列导出极小 JSON 录像字符串（可重播精彩翻盘战），支持自定义道馆/精灵数据包。

---

## 五、参考信源索引与访问受限诚实标注

### 5.1 已核验公开信源（直接 URL）

- **《少年精灵王》同人 Demo 与原版实录**
  - B 站 `BV12XWp6BEMc`（`爱唠嗑的Rock` AI 复刻 Demo）：https://www.bilibili.com/video/BV12XWp6BEMc/
  - B 站 `BV1JV411T7o6` / `BV1eR4y127zD` / `BV1f54y1D78v` / `BV1qt4y1C7ya` / `BV1VL411H7Qy` / `BV1qs4y1M7iy`（本地完整归档见 [`video-deep-archive.md`](video-deep-archive.md)）
- **国内 Flash 页游开源复刻与归档**
  - 赛尔号 TS 怀旧服服务端 `BaiSugar/kose_seer`：https://github.com/BaiSugar/kose_seer
  - 赛尔号标准化数据 API `SeerAPI/seerapi`：https://github.com/SeerAPI/seerapi
  - 赛尔号 H5 助手 `median-dxz/seerh5-assistant`：https://github.com/median-dxz/seerh5-assistant
  - 约瑟传说（赛尔号 2）战斗模拟器 `arcadia-eternity/arcadia-eternity`：https://github.com/arcadia-eternity/arcadia-eternity
  - 约瑟传说 Unity 单机同人 `Brady29655751/Seer2-Restart-Lite`：https://github.com/Brady29655751/Seer2-Restart-Lite
  - 洛克王国协议解析 `yuzeis/Roco-Kingdom-Protocol-Parser`：https://github.com/yuzeis/Roco-Kingdom-Protocol-Parser
  - 洛克王国对战模拟 `myouo/rocoarena`：https://github.com/myouo/rocoarena
  - 洛克王国世界数据与模拟器 `AofeiLi-code/rocom-data`：https://github.com/AofeiLi-code/rocom-data
  - 摩尔庄园 2D 移动版 `touchHLE` 离线复活 `moleworld-dev/MoleWorld-5.5.0-touchHLE-offline`：https://github.com/moleworld-dev/MoleWorld-5.5.0-touchHLE-offline
  - 摩尔庄园页游复刻 `MyApril15/Moles-World`：https://github.com/MyApril15/Moles-World
  - 美食大战老鼠 GameMaker 重制 `Spring-SG/FVM-Reborn`：https://github.com/Spring-SG/FVM-Reborn
  - 奥拉星民间怀旧服演示 `BV1zH3gzMEFB`：https://www.bilibili.com/video/BV1zH3gzMEFB/
  - 留住童年计划（国内 Flash 页游静态资源众包抢救）：http://keep61.com/
- **海外 Flash / 儿童 MMO 复活工程**
  - Club Penguin HTML5 Phaser 3 重写 `wizguin/yukon` & `yukon-server`：https://github.com/wizguin/yukon ｜ https://github.com/wizguin/yukon-server/
  - Club Penguin Legacy：https://play.cplegacy.com/ ｜ Rewritten 条目：https://en.wikipedia.org/wiki/Club_Penguin_Rewritten
  - Neopets Flash 停更追踪（Jellyneo）：https://www.jellyneo.net/?go=end_of_flash_support
  - Neopets 官方 Ruffle 公告与开发日志：https://portal.neopets.com/news/sept23-flashgames ｜ https://portal.neopets.com/news/neopets-dev-log-0514 ｜ https://portal.neopets.com/news/feb12-neopets-brings-back-16-classic-games
  - AQWorlds Infinity（Flash→Unity 管线与 `80% same, +20% better`）：https://aq2d.com/posts/new_vs_old/ ｜ https://aq2d.com/posts/monster_making_101/
  - Flashpoint Archive：https://flashpointarchive.org/ ｜ https://flashpointarchive.org/datahub/Other_Efforts
  - Toontown Rewritten：https://www.toontownrewritten.com/ ｜ https://github.com/toontownrewritten
  - Moshi Online（Ruffle 支持公告）与 Moshi Rewritten 关停记录：https://www.moshionline.net/ ｜ https://moshionline.net/blog/updates/about-playing-with-the-web-extension-ruffle ｜ https://www.virtualpetlist.com/threads/moshi-rewritten-is-closing-down.3854/
- **开源捉宠 RPG、重制法则、打击感与单机离线转型**
  - PokéRogue（Phaser 3）：https://github.com/pagefaultgames/pokerogue
  - Pokémon Showdown & 模块化版 `pkmn/ps`：https://github.com/smogon/pokemon-showdown ｜ https://github.com/pkmn/ps/tree/main
  - Tuxemon：https://github.com/Tuxemon/tuxemon
  - OpenRA：https://github.com/OpenRA/OpenRA/ ｜ OpenRCT2：https://github.com/OpenRCT2/OpenRCT2
  - *Diablo II: Resurrected* 美术与管线（GDC Vault）：https://gdcvault.com/play/1027883/-Diablo-2-Resurrected-The
  - *Link's Awakening* (2019) 任天堂开发者幕后：https://zelda.nintendo.com/links-awakening/blog/director-yoshiki-haruhana/
  - *Darkest Dungeon* 创意指导（GDC）、Brooks Gordon 动画说明、2D 怪物设计：https://www.gdcvault.com/play/1023424/A-Torch-in-the-Dark ｜ https://brx.artstation.com/projects/VAVxX ｜ https://www.gamedeveloper.com/art/creating-terrifying-memorable-2d-monsters
  - *Animal Crossing: Pocket Camp Complete*（The Verge 评测）：https://www.theverge.com/2024/12/3/24312047/animal-crossing-pocket-camp-complete-review-microtransactions
  - *Mega Man X DiVE Offline* 评测：https://www.gameindustry.com/reviews/game-review/diving-into-the-rebalanced-pc-version-of-mega-man-x-dive-offline/ ｜ https://natalie.tf/2023/10/11/mega-man-x-dive-offline-review/
  - *（注：Coromon / Cassette Beasts / Monster Sanctuary / Paper Mario / Pokémon BW / OpenTTD / TapTap 社区差评与私服弃坑讨论综合自 Google `search_web` 检索摘要，其来源为临时重定向链，故正文仅转述事实，未列出易失效的重定向 URL。）*

### 5.2 项目本地交叉引用
- [`video-deep-archive.md`](video-deep-archive.md)（`BV12XWp6BEMc` 对比、原版 `0.60s` 步态、九格加载条、双源原版 BGM）
- [`sheet_rock_demo.jpg`](frames/v2/sheet_rock_demo.jpg)（`BV12XWp6BEMc` 实机 20 格联系表，本次已人工目视核验）
- [`lore-world-maps.md`](lore-world-maps.md)（老玩家回忆高赞点、`213年` 日期 Bug、F5 刷新、停服时间线）
- [`full-site-archive-report.md`](full-site-archive-report.md)（210 张原版透明 RGBA 精灵与 17/24 馆主立绘）
- [`game-design-methodology.md`](game-design-methodology.md) & [`ux-audit-v1.md`](ux-audit-v1.md)（用于交叉去重，识别 V2 新增增量）

### 5.3 访问受限诚实标注（均未绕过）
- **百度贴吧「少年精灵王吧」**：受贴吧反爬限制，未抓取具体楼层贴文；仅获搜索引擎摘要确认其存在与讨论方向。
- **百度百科**（`baike.baidu.com/item/少年精灵王/7390386`）：返回 HTTP `403`（由本地 `lore-world-maps.md` 记录，未绕过）。
- **抖音**（`douyin.com/shipin/7268244953321572411`）：Web 端存在反爬/登录门禁，未抓取视频。
- **小红书 / 微博 / 快手**：封闭站内索引 / OpenCLI Chrome Bridge 未连接，未执行站内抓取。
- **原官网 `www.92jlw.com` / `jl.xoyo.com`**：域名已失效或过期重定向，无原版完整 SWF 可下载。

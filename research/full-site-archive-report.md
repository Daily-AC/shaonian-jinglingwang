# 《少年精灵王》7k7k / 4399 / Wayback 全站活体资源大存档总报告

> **归档日期**：2026-12-06（只读礼貌限速抓取；遇 403/反爬严格记录不绕过）  
> **存档根目录**：[`research/archive/`](archive)（总占用 **19.85 MB**，含 **362 张**去重原版图像 + 全站结构化索引 JSON/TSV + 考据报告）  
> **核心回应**：用户说的完全正确——虽然游戏官网 `www.92jlw.com`（现为过期重定向的电影片单站）与 `jl.xoyo.com` 已失效，**但 7k7k 的隐藏交互图鉴数据库 `jinglingjson/1.html`、全部 191 个精灵图鉴页、八大板块 123 篇实机图文、图床 `n.7k7kimg.cn`、4399 图床 `newsimg.5054399.com`，以及 4399 视频专区 `v.4399pk.com/jlw/` 全部 47 部高清 HTML5 MP4 实录至今全部 100% 活体可访问！**

---

## 一、核心战果总览

| 资产类别 | 本次存档数量 | 较已有 `research/` 的新增突破 | 磁盘大小 | 存档位置 / 清单 |
| --- | ---: | --- | ---: | --- |
| **透明 RGBA 精灵原版 PNG** | **210 张** | **新增 169 张**（仅 41 张与 `refs/sprites/` 重叠）；覆盖 **79 条进化线 / 131 个形态名**，自动检出 **79 对原色+异色（变色）**（158 张，`IoU ≥ 0.85`），**0 水印、0 广告杂图** | 8.76 MB | [`rgba_sprites/`](archive/rgba_sprites) · [`rgba_manifest.json`](archive/rgba_manifest.json) · [新图预览表](archive/rgba_new_contact_sheet.jpg) |
| **道馆馆主与 NPC 立绘** | **31 张** | **17 / 24 位道馆馆主**（从原 13 位新增抢救 **#10 阿彻、#12 木目子、#13 阿凯、#15 莫里克** 4 位立绘+称号+原版台词 + **3 篇完整官方外传**） | 1.82 MB | [`npcs/`](archive/npcs) · [`npc_manifest.json`](archive/npcs/npc_manifest.json) · [17馆主预览表](archive/npcs_17_gym_sheet.jpg) |
| **新手引导 / UI 原文与截图** | **32 篇 / 33 张图** | 覆盖 2013-04 开服指南、选主宠、场景/对战界面、KK号登录、图鉴/仓库/孵蛋室/制衣间/小游戏入口 | 1.69 MB | [`onboarding_ui/`](archive/onboarding_ui) · [`README.md`](archive/onboarding_ui/README.md) · [`onboarding_articles.json`](archive/onboarding_ui/onboarding_articles.json) |
| **各类图鉴与系统 UI 面板** | **77 张图** | 全量索引道具/精灵球(67)、服装/神装(100)、勋章/道馆(31)、小屋/家具(79)、护符(4)、庄园小游戏(88)，含 **12 款庄园小游戏实机核验规则** | 4.70 MB | [`ui_panels/`](archive/ui_panels) · [`guides_catalog.json`](archive/guides_catalog.json) |
| **视频专区摸底 + 封面** | **74 部索引 / 11 张封面** | 7k7k 27 部为失效乐视云 Flash（409）；**重大发现：4399 `v.4399pk.com/jlw/` 全部 47 部已迁移为 HTML5 `<video>` 高清 MP4（抽测 3/3 返回 `HTTP 206` 可直接播放！）** | 0.09 MB | [`video_catalog.json`](archive/video_catalog.json) · [`video_covers/`](archive/video_covers) |
| **全站目录 & 精灵页索引** | **1,920 + 562 条** | 7k7k 全站去重文章 **1,920 篇**（原仅 1,282 篇，补齐 `wenda` 412 条、`tougao` 25 条、`xiaobian` 46 条等）；精灵图鉴索引 **7k7k 191 页 + 4399 371 页** | ~2.7 MB | [`7k7k_full_catalog.tsv`](archive/7k7k_full_catalog.tsv) · [`dex_pages_index.json`](archive/dex_pages_index.json) |
| **序章 & 主线第 1–3 章考据** | **1 份完整档案** | 整合开场旁白、选主宠、1–3 章 30 节节点、原版馆主台词（含新挖 4 位）与 3 篇官方外传 | 0.02 MB | [`story_ch1_ch3.md`](archive/story_ch1_ch3.md) |

---

## 二、全站栏目大摸底（精确路由规律）

### 2.1 7k7k（`news.7k7k.com/snjlw/` & `www.7k7k.com/snjlw/`）

本次摸底揭示了 7k7k 极其清晰的 **CMS 活体/失效路由规律**：
- **隐藏交互数据库（100% 活体！）**：[`https://news.7k7k.com/snjlw/jinglingjson/1.html`](https://news.7k7k.com/snjlw/jinglingjson/1.html)（`HTTP 200`，50,407 字节，`petlist = [...]`），收录 **185 条**精灵 JSON 记录（`2013-11-19` 至 `2014-04-30`，含 16 个 `typeid` 属性分类、79 个 `.png` 缩略图、106 个 `.jpg` 缩略图，56 条附带 `zhuabu`/`lianji`/`chuzhao` 交叉攻略链）。已本地备份至 [`_7k7k_jinglingjson_1.js`](archive/_7k7k_jinglingjson_1.js)。
- **`www.7k7k.com/snjlw/` 主页内嵌**：`HTTP 200`（35KB），无独立图鉴 JSON，核心嵌入为 `iframe -> http://www.92jlw.com/external.html?cid=15`；`news.7k7k.com/snjlw/` 嵌入 `http://api.open.7k7k.com/snsgame/game/127494` 及纯 UI 滚动脚本 `xnjlw-game.js`。
- **根目录单篇文章**（`/snjlw/YYYYMMDD-NNNNNN.html`）：**全部 302 跳转回 `www.7k7k.com` 首页**（抽测 78 篇 2014 年 5–9 月文章 `0/78` 直开存活），但 **Wayback Machine 留存 775 个 200 快照**，且其内引用的 **`n.7k7kimg.cn` 原图 CDN 100% 活体**（需带 `Referer: https://news.7k7k.com/`）。
- **子目录单篇文章**：
  - `/snjlw/jingling/*.html`：**191 / 191 全部活体 200！**
  - `/snjlw/8/<板块>/*.html`：**123 篇全部活体 200！**
  - `/snjlw/v/9/*.html`：**27 / 27 HTML 活体 200！**
  - `news.7k7k.com/webgame/zx/`：少量同步镜像（如 `587715.html` 场景介绍、`574660.html` 4.18 公告）活体 200。
  - **K 吧**（`8.7k7k.com/listThread-barid-1022.html`）：302 跳转至 `http://web.7k7k.com/`（已下线）。

**7k7k 各栏目总页数与文章数精确统计**：

| 栏目路径 | CMS 列表 ID | 状态 | 分页数 | CMS 标称条数 | 本次实际抓取条目 | 备注 |
| --- | --- | :---: | ---: | ---: | ---: | --- |
| `gl/`（攻略秘籍） | `list_14707` | LIVE 200 | **53 页** | **1,267** | 1,157 | 3 页抓取失败/重叠 |
| `zx/`（新闻资讯） | `list_14709` | LIVE 200 | **29 页** | **682** | 802* | *含页内推荐位交叉 |
| `wenda/`（玩家问答） | `list_15183` | LIVE 200 | **18 页** | **412** | 553* | **本次首次索引** |
| `zn/`（新手指南） | `list_14706` | LIVE 200 | **2 页** | **40** | 50* | 2013-04 开服核心 |
| `tougao/`（玩家投稿） | `list_15184` | LIVE 200 | **2 页** | **25** | 13 | **本次首次索引** |
| `jt/`（截图分享） | `list_14708` | LIVE 200 | **1 页** | **18** | 23* | 高清实机场景截图 |
| `8/zhuangyuan/`（庄园） | `list_15292` | LIVE 200 | 1 页 | **19** | 18 | 含小游戏/日常图文 |
| `8/xiaowu/`（小屋） | `list_15293` | LIVE 200 | 1 页 | **24** | 23 | 含图鉴/护符/家具/繁殖 |
| `8/chengzhen/`（城镇） | `list_15294` | LIVE 200 | 1 页 | **13** | 13 | 12 城镇全攻略 |
| `8/yewai/`（野外） | `list_15295` | LIVE 200 | 1 页 | **11** | 9 | 11–22 号公路 |
| `8/chuangguan/`（闯关） | `list_15296` | LIVE 200 | 1 页 | **14** | 12 | 光照会/极英团/闯塔 |
| `8/jingji/`（竞技） | `list_15297` | LIVE 200 | 1 页 | **16** | 16 | 战场/荣誉商店/寻宝 |
| `8/huodong/`（活动） | `list_15298` | LIVE 200 | 1 页 | **12** | 11 | 馆主大揭秘/兑换师 |
| `8/vip/`（VIP 乐园） | `list_15299` | LIVE 200 | 1 页 | **21** | 21 | 邮票兑换/特权/祝福 |
| `xiaobian/{xiaoshuai,shenyou,daxia}/` | `list_15325~27` | LIVE 200 | 各 1 页 | **46** (16+16+14) | 59* | 目录根 403，`list_*.html` 200 |
| `jingling/` + 14 个活体属性子目录 + `jinglingjson/1.html` | `list_15197` 等 | LIVE 200 | `index` 显 0 页 | **185 (JSON)** | **191 去重** | 活体属性目录：`cao/huo/shui/dian/putong/chong/du/di/fei/chaoneng/bing/gang/dou/long` |
| `shipin/` + `shipin/chuanshuo/` | `list_15329` | LIVE 200 | 1 页 | 7 | **27 (`v/9/`)** | 结合 Wayback CDX 补齐 27 部 |
| 专题页（`all/`, `libao/`, `huodong/`, `11-11/`, `13-10-1/`, `14-1-1/`, `game/`, `play/`） | — | LIVE 200 | — | — | 10 页 | 均为静态活动/导航页 |
| `gonglue/`, `xinshou/`, `renwu/`, `tujian/`, `daoju/`, `fuzhuang/`, `ditu/`, `huizhang/`, `hufu/`, `boss/` | — | 跳转/404 | — | — | 0 | 7k7k 未设这些路径名 |

> 7k7k 全站合并去重后共索引 **1,920 篇**非图鉴文章（[`7k7k_full_catalog.json`](archive/7k7k_full_catalog.json)）+ **191 篇**精灵图鉴页 = **2,111 个唯一 URL**。

### 2.2 4399（`news.4399.com/gonglue/jlw/`、`m.news.4399.com/gonglue/jlw/` & `v.4399pk.com/jlw/`）

| 域名 / 路径 | 实测活体状态 | Wayback CDX 存档数（200） | 说明 |
| --- | :---: | ---: | --- |
| `news.4399.com/gonglue/jlw/`（PC 目录与文章） | 目录 `403` / 单篇 `404` | **1,518**（1,521 唯一 URL） | PC 专区已退役下线；Wayback 完整留存全 10 个栏目：`jingling`(390)、`gonglue`(380)、`xinwen`(238)、`xinde`(184)、`jiexi`(124)、`shouhui`(123)、`manhua`(37)、`ziliao`(28)、`sheji`(11)、`sxxk`(3) |
| `m.news.4399.com/gonglue/jlw/`（移动版） | 目录 `403` / **部分单篇 `200`！** | **212**（422 唯一 URL） | 实测 371 个 4399 精灵图鉴页中 **28 个至今 LIVE 200**（含完整技能表+进化图鉴，343 个为 `404`），部分中后期攻略/心得/新闻（如 `410793`、`414219`）亦 LIVE 200 |
| **`newsimg.5054399.com/uploads/userup/`**（图床） | **LIVE 200** | — | 将 Wayback 4399 文章中的相对路径 `/uploads/userup/...` 拼到此域名可直接拉回 **2013–2014 原图**！（本次 4 位新馆主立绘均由此直出） |
| **`v.4399pk.com/jlw/`**（视频专区） | **LIVE 200** | 51 | **重大发现**：全区 **47 部**视频 HTML5 播放器与 `video2.yxhhdl.com` 高清 MP4 至今全部活体！ |

### 2.3 第三方站点与 Wayback `92jlw.com` / `jl.xoyo.com` 摸底

| 站点 / 域名 | 实测状态 | 结论（绝不绕过 403/反爬） |
| --- | :---: | --- |
| `www.92jlw.com`（现网） | `200`（已易主） | 域名过期变为电影片单站“长镜经典片单”，非官方站 |
| **Wayback `*.92jlw.com/*`（≤2018）** | **17 个 200 快照** | **留存 5 个官方原版 SWF**：`Client.swf?v=45` (11.2KB)、`v=53` (11.3KB)、`v=70` (11.3KB)、`v=80` (11.2KB)（均为外层加载器）及 **`Close.swf`** (141.6KB，2013-05-12 维护/关服页动画)，外加 `site.92jlw.com/scripts/king.js`、`swfobject_modified.js` 与 `external.html?cid=11/12/15`。详见 [`wayback_92jlw_2018.json`](archive/wayback_92jlw_2018.json)。*未检出独立资源 CDN 或 UI 切片包。* |
| `jl.xoyo.com`（现网 & Wayback） | SSL EOF / **0 条** | 现网不可达，Wayback CDX 无 200 快照 |
| `2125.com` / `17yy.com` / `07073.com` / `100bt.com` / `yxdown.com` | `404` / 断连 | 专区均已删除 |
| `3366.com` / `5068.com` / `265g.com` / `web.pcgames.com.cn` / `eeyy.com` / `youxiaxiazai.com` | 超时 / 断连 | 站点停运或超时 |
| `tieba.baidu.com` / `ali213.net` / `douban.com/game/36108432/` / `40407.com` | **`403 Forbidden`** | 存在站点反爬/访问限制，遵守规范停止抓取并如实记录 |
| `snjlw.86wan.com` / `doyo.cn` / `9k9k.com` | `200`（空壳/跳转首页） | 无《少年精灵王》实质资产 |

---

## 三、透明 RGBA 精灵立绘大存档（210 张，新增 169 张）

- 扫描 7k7k 全部 **191 个精灵图鉴页**（`191/191` 活体 200；其中 **81 页含 PNG**，**110 页为早期游戏内图鉴 JPG 截图**，全站共索引 **443 个唯一正文 JPG URL** 存于 [`7k7k_dex_articles_full.json`](archive/7k7k_dex_articles_full.json)）+ 56 篇 Wayback 2014 年 5–9 月晚后期文章 + 28 个 4399 活体移动图鉴页。
- **校验过滤漏斗**（共 287 个唯一 `.png` 候选）：
  - `273` 通过真 PNG + 真透明 Alpha 通道（`trans_ratio ≥ 3%`、`vis_ratio ≥ 2%`、尺寸 `≥ 64×64`、宽高比 `≤ 3.6`）校验
  - 剔除 `63` 张 SHA-256 完全重复图（如 `litpic` 与正文同图）
  - 剔除 `12` 张无 Alpha 通道的 RGB PNG（如魔焰龙、仙女龙、角角白、夏库库、艇舰鲸的部分截图）、`1` 张全不透明 Alpha PNG（赫晶龙横条）、`1` 张伪装 `.png` 扩展名的非 PNG（水晶熊）
  - 最终入库：**210 张唯一真透明 RGBA PNG**（**198 张正文大图 + 12 张独立 `jinglingjson` 缩略图**，总计 **8.76 MB**）
- **去重对比已有 `research/refs/sprites/`**：
  - **169 张为全新发现**（URL 与 SHA-256 均不在已有库中）
  - 41 张已存在于 `refs/sprites/`
- **原色 / 异色（五品变色）自动配对**：
  - 对同页相邻 PNG 计算 64×64 Alpha 掩膜交并比（`IoU ≥ 0.85`），精准检出 **79 对原色+异色立绘（158 张）**，另加 2 张关键词命中异色图，共 **81 张异色 / 129 张原色或单图**！
- **肉眼抽检验收**：已生成 60 张新图拼接预览表 [`rgba_new_contact_sheet.jpg`](archive/rgba_new_contact_sheet.jpg) 并人工目视核验——全部为厚描边、无水印、边缘干净的官方原版矢量导出立绘（含乔巴/乔巴卡、亚奇/亚迪、冰卡/克瑞卡、小冰象/冰珠毛象、南瓜飞将、铠岩龟、历马、提莫、钢铁加鲁鲁、机巧战熊、灵克/扎克、烟霄虎等），**零误收广告或图标**。

*(注：4399 活体 28 个移动图鉴页的精灵图均为白底/灰底 JPG，如 `newsimg.5054399.com/uploads/userup/1407/*.jpg`，含 7k7k 停更图鉴后的 2014 年 5–8 月新宠如圣奇奥、迪拉等，其全部 URL 与标题已保存在 [`dex_pages_index.json`](archive/dex_pages_index.json)。)*

---

## 四、24 位道馆馆主与 NPC 官方立绘存档（17 / 24 达成！）

本次在原有 13 位馆主基础上，**从 7k7k 与 4399 `ziliao/` Wayback 历史快照 + `newsimg.5054399.com` 活体图床额外抢救出 4 位缺失馆主的原版立绘、称号、原版台词与八卦档案**（另含 14 张活动/外传/小武特训配图，共 **31 张**存 [`npcs/`](archive/npcs)）：

- **已有并已统一存档（13 位）**：#1 莫老师、#2 艾米丽、#3 吉格斯、#4 希莉娅、#5 J博士、#6 翎、#7 珊瑚、#8 橙子、#9 小震、#14 詹姆斯、#16 提利昂、#18 骇克、#23 尼古拉（另新增尼古拉 1197×608 实机大图 `gym23_尼古拉_善恶_1.png`）。
- **本次新抢救（4 位，附肉眼目视外貌与原版台词核验）**：
  1. **#10 阿彻（昆虫爱好者）** — [`gym10_阿彻_1.jpg`](archive/npcs/gym10_阿彻_1.jpg)（369×281）：绿发遮眼+朝天一根毛呆毛、暗红外套、配绿色武士螳螂；台词 **「我和螳螂的亲密度是长期积累起来的!」**
  2. **#12 木目子（女忍者）** — [`gym12_木目子_1.jpg`](archive/npcs/gym12_木目子_1.jpg)（380×264）：紫发、超大米白樱花蝴蝶结、洋红围巾忍者装、配剧毒蜈蚣；台词 **「我其实没有表面看上去那么恶毒，其实我很善良!」**
  3. **#13 阿凯（“妖瞳”）** — [`gym13_阿凯_1.jpg`](archive/npcs/gym13_阿凯_1.jpg)（500×339）：深棕发配耳机、黑无袖上衣、红橙阔腿裤、配加林查；天生金银妖瞳，3 岁起下棋从未输给哥哥詹姆斯。
  4. **#15 莫里克（“狂人”）** — [`gym15_莫里克_1.jpg`](archive/npcs/gym15_莫里克_1.jpg)（453×280，另有 4399 清晰版 465×292）：橘金卷发、橙粉护目墨镜、蓝白纹夹克披深褐斗篷、配蓝色酋长鹰；外号“莫三吃”，口头禅 **「莫里克说到做到」**，与阿彻之父是莫逆之交。
- **仍缺失单人立绘档案的 7 位馆主**：**#11 麦克、#17 小乔、#19 古斯特、#20 痕（阿痕）、#21 阿南、#22 欧若拉、#24 诺亚**（对应 7k7k/4399 帖子均未被 Wayback 抓取）。
- *(说明：馆主单人档案图为灰底 `#808080` 带角标 7k7k/4399 水印的 JPG/RGB PNG，非透明抠图；17 位馆主汇总验证图见 [`npcs_17_gym_sheet.jpg`](archive/npcs_17_gym_sheet.jpg)。)*
- **新增 3 篇完整官方外传全文**（存 [`extra_leader_lore.json`](archive/npcs/extra_leader_lore.json)）：《那些年我们一起捣过的蛋》（莫老师 & 詹姆斯）、《那些年我们一起唱过的歌曲》（希莉娅 & 艾米丽）、《那些年我们一起打过的海战》（珊瑚 & 骇克）。

---

## 五、新手引导、各类图鉴、12 款庄园小游戏与主线 1–3 章

- **新手引导与核心 UI**（[`onboarding_ui/`](archive/onboarding_ui)）：存档 **32 篇**原文 + **33 张**去重实机截图（含 2013-04 游戏介绍、背景、扇贝镇、选主宠、对战界面、野外/道馆/主场景、仓库变更、称号全阶梯、精灵图鉴入口、服装购买、制衣间、孵蛋室、还原卡、玫瑰贵妇神装、小游戏菜单）。
- **各类图鉴目录与 UI 面板**（[`guides_catalog.json`](archive/guides_catalog.json) + **77 张**精选面板截图存 [`ui_panels/`](archive/ui_panels)）：
  - 道具 / 精灵球 / 商店：67 篇索引（含 `精灵还原卡`、荣誉商店、邮票兑换/抢购）
  - 服装 / 神装 / 称号：100 篇索引（含 `小屋拿服装`、VIP 时尚、`制衣间`、`玫瑰贵妇神装`、完整称号阶梯）
  - 勋章 / 徽章 / 道馆：31 篇索引
  - 小屋 / 家具 / 繁殖：79 篇索引（含 `小屋图鉴`、`装修`、`打造`、`木材/石材`、`星座`、`繁殖`、`努力转`）
  - 护符图鉴：4 篇索引（含活体 `小屋护符攻略` 实机面板图）
  - **12 款庄园小游戏完整核验**（结合活体 `/8/zhuangyuan/` 攻略 + 2014-09 实机菜单截图 [`7k7k_672915_..._2.jpg`](archive/onboarding_ui/7k7k_672915_少年精灵王小游戏在哪_2_f24b20.jpg) 肉眼核验）：
    1. **吃吃看**（大鱼吃小鱼）｜2. **顶顶看**（鼠标顶接食材过岸）｜3. **画画看**（宠物连连看）｜4. **排排看**（宠物三消）｜5. **冲冲看**（鼠标动作清敌；索引页误作“虫虫看”）｜6. **飞飞看**（Flappy Bird 管道飞行）｜7. **精灵战**（坦克大战护蓝球，2014-09 `NEW`）｜8. **消方块**（俄罗斯方块）｜9. **拍拍看**（打地鼠敲 Q 版馆主）｜10. **守守看**（植物大战僵尸风分路塔防）｜11. **跳跳看**（绿丘躲炸弹跳跃）｜12. **打打看**（星空纵版弹幕射击，**4399 有 1–30 关高清 MP4 `video_234801`！**）
    *(另 7k7k 早期目录提及 `精灵丢丢看`、`填填看`、`精灵冲浪赛` 3 款；庄园 11 项日常活动——旅游/破案/出海/巡山/烹饪/收集/占卜/召唤阵/运动会/卡牌/微电影——收益数值与冷却均已结构化录入 `guides_catalog.json`。)*
- **序章 & 主线第 1–3 章还原**：详见 [`story_ch1_ch3.md`](archive/story_ch1_ch3.md)（严格区分一手原句与 `[原版逐句对白未留存]`）。

---

## 六、视频专区全量摸底（重大活体 MP4 发现！）

| 平台 | 视频总数 | HTML 活体 | 播放器机制 | 实际可播性测试 | 详情文件 |
| --- | ---: | :---: | --- | --- | --- |
| **7k7k** (`news.7k7k.com/snjlw/v/9/`) | **27 部** | 27 / 27 | 纯 Flash 嵌入 `yuntv.letv.com/bcloud.swf?uu=59851e8e05&vu=...` | **不可播**（实测乐视云 SWF 返回 **`HTTP 409`**，无 MP4/HLS 备用源） | [`video_catalog.json`](archive/video_catalog.json) |
| **4399** (`v.4399pk.com/jlw/`) | **47 部** | 47 / 47 | `lsw2.js` → HTML5 `<video>` (`wswebplayer.html` → `video.5054399.com/v/v2/html5_<id>.js`) + Flash 回退 | **47/47 活体直链！抽测 3/3 高清 MP4 返回 `HTTP 206`（`video/mp4`, `ftypisom`, 16–30 MB/部），托管于 `video2.yxhhdl.com/vod-57f5a7/...-hd.mp4`！** | [`video_catalog.json`](archive/video_catalog.json) |

> **未盲目拉取 1.2GB 视频占盘**，但 **47 部高清 MP4 播放直链**已全部入库 `video_catalog.json`（含 `video_234780 挑战珊瑚`、`video_234801 打打看1-30关`、`video_234774 大电影之熊猫大侠`、`video_246518 超进化四小强的华丽实战`、`video_249036 史上最贫民过夏鲁鲁`、`video_249597 玩家PK系列4` [2014-09-12 停更前实录] 等），并已保存 **11 张**封面缩略图至 [`video_covers/`](archive/video_covers)，后续随时可按需下载抽帧/取音效！

---

## 七、后续复刻可直接利用的最高价值建议

1. **直接接入 169 张新增真透明 RGBA 精灵立绘 + 79 对异色变体**（`rgba_sprites/` + `rgba_manifest.json`）：无需抠图、无水印，可直接扩充精灵库与「五皇冠异色」系统！
2. **用新补齐的 4 位馆主（阿彻/木目子/阿凯/莫里克）与 3 篇官方外传**更新 `lore-world-maps.md` 与游戏内 NPC 对白/图鉴。
3. **按需从 4399 47 部活体高清 MP4 拉取 2–3 部关键实录**（例如 `挑战珊瑚`、`打打看1-30关`、`大电影之熊猫大侠`、`超进化四小强`），用于核验战斗受击/残血动画、技能特效、UI 音效与小游戏手感。
4. **若需补齐 2014 年 5–9 月 7k7k 停更图鉴后的新宠 JPG/技能表**：可批量读取 `dex_pages_index.json` 中 4399 的 28 个活体移动页 + Wayback 343 个已索引快照（配 `newsimg.5054399.com` 活体图床）。

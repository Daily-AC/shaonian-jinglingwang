# 少年精灵王 · 非商业复刻与考古档案馆（Sinomon Master）

[![CI](https://github.com/Daily-AC/shaonian-jinglingwang/actions/workflows/ci.yml/badge.svg)](https://github.com/Daily-AC/shaonian-jinglingwang/actions/workflows/ci.yml)
[![QQ 交流群](https://img.shields.io/badge/QQ%E7%BE%A4-1135863747-12B7F5?logo=tencentqq&logoColor=white)](https://qm.qq.com/q/NVC2FlW1iY)
[![Code License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/Code-PolyForm%20Noncommercial%201.0.0-blue.svg)](LICENSE)
[![Research License: CC BY-NC-SA 4.0](https://img.shields.io/badge/Research-CC%20BY--NC--SA%204.0-orange.svg)](NOTICE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](package.json)

> **[免费游玩 · snjlw.z10.dev](https://snjlw.z10.dev/)**
>
> 这是玩家自发制作的免费复刻版。注册和游玩无需付费，也不需要购买网址、账号或激活码。我们没有授权任何人代售。
>
> 如果你为进入本站付过钱，请保留商品截图、聊天记录和订单，向交易平台申请退款并举报。
>
> 本项目是对 2012–2014 年经典中文 Flash 精灵收集页游 **《少年精灵王》（趣丸岛物语）** 的非商业怀旧复刻与全网一手考古档案馆。
> 无论你是还记得某只精灵/某句剧情的老玩家、手里留着老截图/录屏/SWF 的收藏者、画师，还是擅长传统开发或 AI Coding 的开发者，都欢迎一起加入，让任何想复刻它的人都能在这里直接找到资料、规格与可运行底座。

- **更新公告**：[https://snjlw.z10.dev/updates](https://snjlw.z10.dev/updates)
- **玩家与开发交流 QQ 群**：[少年精灵王复刻（`1135863747`）](https://qm.qq.com/q/NVC2FlW1iY)
- **考古资料总览**：[research/README.md](research/README.md)（含 519 MB 原始录屏/站点归档/贴吧原图 [GitHub Release 下载](https://github.com/Daily-AC/shaonian-jinglingwang/releases/tag/archive-2026-12)）
- **贡献与开发范式**：[CONTRIBUTING.md](CONTRIBUTING.md) · [CLAUDE.md](CLAUDE.md)

![少年精灵王首页封面](docs/images/cover-splash.jpg)

---

## 实机预览

| 源深镇 · 我的小屋（新手引导） | 11 号公路 · 野外探索与捕捉 | 游戏内同步更新公告板 |
| :---: | :---: | :---: |
| ![我的小屋](docs/images/world-home.jpg) | ![11号公路](docs/images/world-route11.jpg) | ![更新公告](docs/images/updates-modal.jpg) |

---

## 核心特性

- **忠实 960×560 经典舞台**：四材质 Flash 边框体系、手绘风高清封面、完整 `splash → prologue → login → server → starter → world / battle` 流程。
- **精灵与玩法还原**：166 只可游玩精灵（462 条完整图鉴考据档案）、16×16 属性相克与皇冠/异色机制、主线剧情、24 道馆体系、超进化、温泉泡汤、庄园召唤阵、小屋工坊、每日活跃/答题/活动中心等。
- **多人联机与云端存档**：基于 Node 22 原生 `node:sqlite` + WebSocket 的轻量服务端，支持 3 角色存档槽、同图实时同屏、私人小屋独处、断线退避重试、断网刷新待传对账与服务端版本更新平滑提示。
- **内置玩家反馈与单真源更新公告**：意见信箱支持粘贴/拖拽最多 3 张截图（服务端魔数校验）；[releases/changelog.json](releases/changelog.json) 一份真源同时驱动网页端 `/updates`、游戏内公告弹窗与可选的群公告机器人脚本。
- **完整的一手考古档案**：10 卷系统研究圣经 + 14 份结构化 JSON/TS 规格书 + 汇总联系表直接入库；原始视频、7k7k/4399 归档、贴吧无水印原图、抽帧与音频参考打包挂在 GitHub Release。
- **5 层自动化安全网 + AI 友好工程底座**：`typecheck / lint`（L0）、单元测试（L1）、HTTP/WS 契约测试（L2）、Golden 回归（L3）、属性测试 PBT + 确定性仿真 DST（L4），浏览器另测新号首捕与重进、示例档布局。详见[验收范围](.acceptance/notes.md)。

---

## 快速开始

以下命令运行现有维护客户端。新前端独立起步，历史试验不作为开发基线。当前工作边界见[项目入口](CLAUDE.md)。

### 方式一：本地运行（推荐，需 Node.js >= 22.10）

```bash
git clone https://github.com/Daily-AC/shaonian-jinglingwang.git
cd shaonian-jinglingwang
npm ci
npm run build
npm start
# 打开浏览器访问 http://127.0.0.1:8795/
# 更新公告页：http://127.0.0.1:8795/updates
```

> 服务端使用 Node 22 内置 `node:sqlite`，**无需安装外部数据库或配置任何外部 CDN**，默认直接提供 `public/assets/` 本地资源。

### 方式二：前后端开发联调

```bash
# 终端 1：启动服务端（默认监听 127.0.0.1:8795）
npm run build && npm start

# 终端 2：启动 Vite 热更新（:5173，自动代理 /api 与 /ws 到 :8795）
npm run dev
```

### 方式三：Docker 一键部署

```bash
docker build -t shaonian-jinglingwang:local .
docker run -d --name snjlw \
  -p 8795:8795 \
  -v snjlw_data:/data \
  shaonian-jinglingwang:local
```

可选环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` / `BIND` | `8795` / `0.0.0.0` | 服务监听端口与地址 |
| `SNJLW_DB_PATH` | `./data/snjlw.sqlite` | SQLite 数据库路径（截图存同目录 `feedback_uploads/`） |
| `SNJLW_ADMIN_TOKEN` | _（未设置）_ | 管理只读接口鉴权令牌；**未设置时自动 fail-closed 返回 `403`** |
| `VITE_CDN_BASE`（构建参数） | _（空，走本地）_ | 可选外部静态**媒体**资源 CDN 前缀（**严禁**放可执行 JS/CSS） |

---

## 常用快捷键

| 按键 | 功能 |
| --- | --- |
| `点击地面` / `WASD` / `方向键` | 角色移动与首宠跟随 |
| `Space` / `E` | 与最近 NPC 或场景物体互动 / 推进对话 |
| `M` / `P` / `B` / `K` / `H` | 世界地图 / 精灵背包 / 道具背包 / 精灵图鉴 / 回到小屋 |
| `1`–`4` | 战斗中快捷释放技能 |
| `Esc` | 关闭当前弹窗 |

---

## 项目结构

```text
├── src/                  # React 19 + Canvas 前端（960×560 舞台、引擎、弹窗、样式）
├── server/               # Node 22 HTTP + WebSocket + node:sqlite 服务端与 /updates 渲染
├── shared/               # 前后端共享协议与校验规则
├── public/assets/        # 地图、精灵、NPC、道具、UI、音视频等可运行静态资源
├── releases/             # changelog.json 更新日志唯一真源
├── research/             # 10 卷考古圣经、14 份 JSON/TS 规格书与素材汇总图（详见 research/README.md）
├── tests/                # L1 unit / L2 contract / L3 golden / L4 pbt & dst 自动化测试
├── .acceptance/          # 5 层安全网配置、受保护路径与验收说明
├── scripts/              # 验证脚本（CDP QA、FTUE 零重叠门禁）与 scripts/loop/ 内外循环工具
├── agents/skills/        # 项目级 AI Agent 技能真身（软链到 .claude/skills 与 .agents/skills）
├── docs/adr/             # 历史决定及理由（按需查阅）
└── .github/              # Issue/PR 模板与 GitHub Actions CI/CD 工作流
```

---

## 测试与校验命令

```bash
npm run typecheck         # L0: 前后端 TypeScript 类型检查
npm run lint              # L0: ESLint 代码检查
npm run test:unit         # L1: 单元测试
npm run test:contract     # L2: HTTP / WebSocket 契约测试
npm run test:golden       # L3: Golden 回归测试
npm run test:pbt          # L4: fast-check 属性测试
npm run test:dst          # L4: 确定性仿真测试
node scripts/loop/validate-changelog.mjs   # 更新日志格式与玩家文案净屏校验
node scripts/verify-ftue-bbox.mjs          # 现有客户端新号首捕与重进、示例档布局（需 Chrome）
```

---

## 考古原始资料包

为保持 `git clone` 轻量快速，**文字圣经、结构化 JSON/TS 规格与汇总联系表**直接保存在仓库 `research/` 目录中；约 **555 MB（压缩后 519 MB）** 的原始录屏、站点归档、贴吧无水印原图、视频抽帧与音频参考打包托管在 GitHub Release：

👉 **[下载 `archive-2026-12` 完整考古资料包](https://github.com/Daily-AC/shaonian-jinglingwang/releases/tag/archive-2026-12)** · 目录说明与 SHA256 校验方法见 [research/README.md](research/README.md)。

---

## 参与贡献

我们非常欢迎**所有形式**的贡献，详见 [CONTRIBUTING.md](CONTRIBUTING.md)：

1. **老玩家记忆与老素材投稿**（无需会写代码！）：使用「童年记忆 / 考古素材投稿」Issue 模板分享你记得的精灵数值、剧情台词、活动规则、老截图或录屏链接。
2. **体验反馈与 Bug 报告**：通过游戏顶部「意见信箱」附图反馈，或提交 Bug Report Issue。
3. **代码、美术与 AI Coding 贡献**：维护修复和新前端试验分别提交。先读 [CLAUDE.md](CLAUDE.md) 与 [CONTRIBUTING.md](CONTRIBUTING.md)，在独立分支/worktree 开发并通过全部 CI 门禁后提 PR。

---

## 加入交流群

欢迎加入玩家与复刻开发者交流 QQ 群 **【少年精灵王复刻】**（群号：`1135863747`），第一时间看版本更新、一起联机捉宠、分享老截图与童年回忆：

- **一键加群**：[https://qm.qq.com/q/NVC2FlW1iY](https://qm.qq.com/q/NVC2FlW1iY)

<img src="docs/images/qq-group-qr.jpg" alt="QQ 群 少年精灵王复刻（1135863747）二维码" width="260" />

---

## 许可与版权声明

- **原创源代码**（`src/`、`server/`、`shared/`、`scripts/`、`tests/` 等）：采用 **[PolyForm Noncommercial 1.0.0](LICENSE)**。源码公开，欢迎非商业学习、改编和分享。分发时请附上许可及 [NOTICE](NOTICE) 中的必要声明。此前按 MIT 许可发布的代码仍适用原条款。
- **原创考古文档与结构化规格**（`research/bible/`、`research/spec/`、`research/*.md` 等）：采用 **CC BY-NC-SA 4.0**（署名-非商业性使用-相同方式共享）。
- **第三方与原版 IP 声明**：《少年精灵王》原始游戏名称、世界观、角色/精灵设定及相关历史归档参考资料的著作权归原著作权方（上海西山居趣丸网络科技有限公司 / 相关权利方）所有。本项目为纯非商业、无付费入口的粉丝怀旧研究与学习复刻项目；**如权利人认为任何内容存在侵权，请按 [NOTICE](NOTICE) 中的联系渠道告知，我们将在核实后第一时间配合下架或移除。**

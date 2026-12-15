# 贡献指南与开发范式（Contributing Guide）

欢迎一起维护《少年精灵王》非商业复刻与考古档案馆！无论你会不会写代码，都可以在这里找到适合自己的参与方式。

请先阅读 [许可分层与版权声明](NOTICE)。提交原创代码前，请确认你有权按 [PolyForm Noncommercial 1.0.0](LICENSE) 提供该贡献。引用第三方内容时，请注明来源及许可。

---

## 一、4 种参与方式

1. **老玩家记忆 / 考古素材投稿（零代码门槛）**  
   如果你记得某只精灵的进化条件、某段剧情台词、某个冷门活动，或手里留着老截图/录屏/音频/SWF，请使用 **「童年记忆 / 考古素材投稿」** Issue 模板提交。
2. **Bug 反馈与体验建议**  
   提交 Issue 前先搜一下已有 Issue 与 [releases/changelog.json](releases/changelog.json)，避免重复报告已修复的问题。Bug 报告尽量附上截图、所在地图、角色步数与浏览器类型。
3. **美术与音视频优化**  
   允许对模糊/缺失素材做高清重绘或修复，但**禁止改变原版主题、风格、配色与意境**；精灵与图标须为干净透明底 RGBA，无杂色毛边。
4. **代码与 AI Coding 贡献**  
   仓库内置了面向 AI Coding Agent 的完整地图（[CLAUDE.md](CLAUDE.md) / `AGENTS.md`）与项目技能（`agents/skills/`），非常欢迎用 Claude Code、Codex、Antigravity 等工具协作开发，但**所有 PR 都必须由提交者亲自验收并通过全部门禁**。

---

## 二、5 条核心铁律（合入红线）

详见 [.acceptance/notes.md](.acceptance/notes.md#L31-L36)，所有需求评审与 PR 审查均以此为准：

1. **先 1:1 还原原版，再渐进优化**：优先忠实复刻 2012–2014 原版布局、样式与玩法，再做克制的体验打磨；拒绝脱离原版的花哨魔改。
2. **先跑起来，再跑好，再跑快**：先保证核心闭环正确可玩，再优化手感与性能。
3. **拒绝过早优化**：不做无实测数据支撑的提前抽象与过度包装。
4. **面向 10 岁真实玩家，严禁开发者视角污染**：界面、弹窗、提示与更新日志里禁止出现内部术语（如 `SQLite / WebSocket / 409 / CDN / API / 重构 / 缓存`）以及元叙事禁词（详见 [09_player_copy_purge_audit.md](research/bible/09_player_copy_purge_audit.md)）。
5. **新号 HUD 零重叠门禁**：任何涉及首页、HUD、新手引导或弹窗布局的改动，必须确认在 `960×560` 舞台内零遮挡、零截断、零 `backdrop-filter: blur(...)`、零原生 UI emoji 冒充图标。

---

## 三、开发工作流（分支、Worktree 与提交规范）

### 1. 环境准备

- **Node.js >= 22.10**（使用原生 `node:sqlite` 与 `--experimental-strip-types`）
- 安装依赖：`npm ci`

### 2. 分支命名规范

| 前缀 | 用途 | 示例 |
| --- | --- | --- |
| `feat/` | 新玩法、新精灵、新地图或新系统还原 | `feat/route15-hotspring-egg` |
| `fix/` | Bug 修复、文案净屏、布局遮挡修复 | `fix/xiakuku-evo-chain` |
| `hotfix/` | 影响在线玩家的紧急修复 | `hotfix/save-conflict-race` |
| `docs/` | 文档、考古资料、规格书补充 | `docs/archive-gym-leaders` |
| `refactor/` | 不改行为的结构整理 | `refactor/battle-formula` |
| `chore/` | 构建、CI、脚本与工程维护 | `chore/ci-node-cache` |

> **多任务 / 多 Agent 推荐**：使用树外 worktree 保持 `main` 只读干净，避免并行会话互相覆盖：
> ```bash
> ./scripts/loop/wt.sh new fix/my-bug   # 建在 ../shaonian-jinglingwang-worktrees/my-bug/
> ./scripts/loop/wt.sh ls               # 查看进行中的 worktree
> ```

### 3. 提交信息（Conventional Commits）

```text
<type>(<scope>): <简明中文或英文说明>
```

示例：`fix(pokedex): 修复切换异色精灵时残留旧图滤镜的问题`、`docs(research): 补充第 5 章道馆馆主对话考据`。

### 4. 单一真源与受保护文件

- **更新日志真源**：面向玩家的改动只需在合入/发版时更新 [releases/changelog.json](releases/changelog.json)，禁止手动把同一份日志复制粘贴到多处。
- **受保护契约路径**（见 [.acceptance/layers.json](.acceptance/layers.json)）：`package.json`、`tsconfig*.json`、`eslint.config.*`、`tests/**`、`.acceptance/ends.json`、`.acceptance/login/**`。**不要为了“让测试通过”而偷偷削弱或删除已有测试**；如确需新增/调整契约，请在 PR 描述中明确说明原因。
- **严禁提交敏感信息**：任何 API Key、Token、Cookie、私钥、内网主机/IP、个人路径（如 `/Users/...`）或未脱敏玩家数据均禁止入库。个人运维配置请放在已 gitignore 的 `local/config/loop.json`。

---

## 四、提 Issue 规范

- 先搜索已有 Issue，避免重复。
- 一次 Issue 只聚焦**一个明确问题或一条建议**。
- 使用对应的 GitHub Issue 模板（Bug 报告 / 童年记忆与素材投稿 / 功能建议）。
- **理性预期**：维护者会对照 [research/spec/](research/spec/) 与 5 条铁律做批判性评审（`ACCEPT / DEFER / REJECT`）；与原版设定冲突或容易造成数值膨胀的建议可能会被说明理由后拒绝。

---

## 五、提 PR 规范与提交前必跑检查

提交 PR 前请在本地依次跑完以下检查（与 GitHub Actions CI 一致）：

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run test:contract
npm run test:golden
npm run test:pbt
npm run test:dst
node scripts/loop/validate-changelog.mjs
npm run build
```

若本次 PR **涉及前端 UI / 布局 / 文案**：

1. 额外跑通新号 HUD 零重叠门禁（需本机 Chrome）：
   ```bash
   node scripts/verify-ftue-bbox.mjs
   ```
2. 在 PR 描述中附上 **修改前/修改后的真实浏览器截图**（`960×560` 舞台；如改 `/updates` 需附桌面 + 390px 手机宽度截图）。
3. 保持 PR **小而聚焦**（单次 PR 解决一个独立问题），禁止顺手无关格式化整仓文件。

---

## 六、给 AI Coding 贡献者的特别提示

- 先让 Agent 读 [CLAUDE.md](CLAUDE.md) → [.acceptance/notes.md](.acceptance/notes.md) → 对应 `research/spec/*.json`。
- **禁止“写代码的 Agent 自审 UI”**：请至少在独立新上下文执行一次 [ui-ux-reviewer](agents/skills/ui-ux-reviewer/SKILL.md) 截图核验，或由你自己打开真浏览器点一遍再提 PR。
- 评审和回复 PR 评论时请用人类能读懂的简洁语言说明改动意图与实测结果，不要直接贴大段未消化的 AI 日志。

---

## 七、可选：私有运维与内外循环配置

如果你自己 Fork 并部署了在线服，希望启用 `scripts/loop/` 下的反馈巡检或群公告机器人，请在本地创建**不入库**的 `local/config/loop.json`：

```json
{
  "dbSshHost": "your-game-server-ssh-host",
  "qqSshHost": "your-onebot-ssh-host",
  "bridgeContainer": "your-onebot-bridge-container",
  "groupId": "123456789",
  "deployScript": "/path/to/your/deploy.sh",
  "baseUrl": "https://your-domain.example.com",
  "quietStart": "23:30",
  "quietEnd": "08:30",
  "cooldownMinutes": 60,
  "maxChars": 480
}
```
（若游戏服与 OneBot 容器在同一台机器上，也可只填一个 `"sshHost"`。）

- 详细范式见 [ADR-001：内外循环自动化开发范式](docs/adr/2026-12-07-inner-outer-loop.md)。
- `scripts/loop/announce-release.sh` **默认 `--dry-run`**，不会在未显式传 `--send` 时发出任何消息。

# 《少年精灵王》Acceptance Notes

## 1. 被测实例启动命令（Milestone 2 起统一服务端入口）
- 构建前端与服务端：`npm run build`
- 开发态联调（Vite `:5173` 代理 `/api` 与 `/ws` 到 `:8795`）：`npm run dev`
- 临时隔离实例（验收推荐，使用临时 SQLite 文件，勿污染开发/生产库）：
  - `TMP_DB=$(mktemp -d)/snjlw.sqlite`
  - `PORT=8795 BIND=127.0.0.1 SNJLW_DB_PATH="$TMP_DB" node dist-server/server/index.js`
- 线上只读地址（已写入 `ends.json` 的 `live`，`proof` 禁止对其发写请求）：`https://snjlw.z10.dev`

## 2. 关键路由与界面入口
- 单页 960×560 固定舞台（`.game-stage`），无多页面路由，通过状态机切换：`splash` → `login` → `server` → `starter` → `world` / `battle`。
- `SplashScreen`：
  - 主入口：`button[aria-label="开始游戏"]`（中央金色齿轮 `开始 / START`）
  - 注册直达：`button[aria-label="注册账号"]`
  - 画质切换：`[role="radiogroup"][aria-label="画面品质"]`
- `LoginScreen`：
  - 登录/注册切换、账号/密码输入框、3 个角色存档槽位（`槽位 1` / `槽位 2` / `槽位 3`）
- `ServerSelectScreen`：
  - `button` 「快速进入」（直接进入 `0001 源深镇`）或「进入服务器」
- `StarterSelectScreen`：
  - Step A（训练师登记表）→ Step B（选择 `youyalu` / `huoxintu` / `boboxiong`）→ 进入 `world`（`mapId: 'home'`）
- 调试/只读检查钩子：`window.__SNJLW__`（仅用于断言与状态核查，不用于绕过用户流程）。

## 3. 已知注意事项与坑
- 舞台内严禁使用 `backdrop-filter: blur(...)` 与 UI emoji；文案禁止触发 `scripts/test-engine.ts` 中的 `forbiddenMeta` 正则。
- `node --experimental-strip-types --test` 在 Node v22.23.4 上执行时，必须传 glob（如 `'tests/unit/*.test.ts'`）而非目录名；同时 `L1`/`L2`/`L3.golden`/`L4.pbt`/`L4.dst` 均使用 `"count": "node-test"` 以保证 `proof net` 精确计数。
- `eslint --format unix .` 依赖 `eslint-formatter-unix`（ESLint 10 已将其从核心拆出）。
- 隔离测试时始终使用独立临时 SQLite 文件，测完按 PID 终止临时服务进程，不使用 `pkill -f`。

## 4. 产品与工程铁律（用户明确要求）
1. **先 1:1 还原原版，再渐进优化**：先忠实复刻 2013–2014 原版布局、样式与 UX，再做克制的渐进体验优化，禁止脱离原版自造花哨改版。
2. **先跑起来，再跑好，再跑快**：按「可运行 → 体验好 → 性能优」推进，避免未验证闭环前堆叠复杂工程。
3. **过早优化是万恶之源**：拒绝无实测依据的提前抽象、冗余状态同步 UI 与过度包装。
4. **面向 10 岁真实玩家，严禁开发者视角污染**：所有可见界面仅保留 2013 年 10 岁玩家能自然读懂的沉浸式文案，严禁暴露开发者视角文字、云端同步/缓存状态胶囊、底层数值公式、`单机/原版/零氪/重逢版` 等元叙事标签与多余提示（详见 [09_player_copy_purge_audit.md](../research/bible/09_player_copy_purge_audit.md)）。
5. **新号 HUD 零重叠门禁**：每次 UI 改动必须通过真实新号 `step 0~6` 全流程 HUD 包围盒零重叠门禁校验（`node scripts/verify-ftue-bbox.mjs`，产出 `.shots/ftue_hotfix/report.json` 与截图），确认无遮挡、无截断、无双重重复提示、埋点与意见信箱落库后方可放行。

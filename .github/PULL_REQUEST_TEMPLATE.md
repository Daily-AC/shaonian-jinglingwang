## 改动摘要
<!-- 用 1~3 句话说明本次 PR 做了什么、为什么这样改。 -->

关联 Issue：<!-- 例如 Closes #12（无则写 N/A） -->

## 改动类型
- [ ] `feat`：新功能 / 原版玩法或精灵还原
- [ ] `fix`：Bug 修复 / 布局遮挡 / 文案净屏
- [ ] `docs`：文档 / 考古资料 / 规格书
- [ ] `refactor`：重构（不改变行为）
- [ ] `chore`：构建 / CI / 工程脚本

## 范围与安全
- [ ] 标明维护客户端或独立试验、实际入口、版本和影响范围。历史依据、未确认内容、主动改动分别说明。
- [ ] 面向 10 岁真实玩家：无开发者术语（`SQLite/WebSocket/409/CDN/API/重构` 等）与元叙事禁词
- [ ] 舞台内未使用 `backdrop-filter: blur(...)` 或原生 UI emoji 冒充图标
- [ ] 无明文密钥、Token、私有 IP、内网主机名或本机绝对路径（`/Users/...`）
- [ ] 若改动了玩家可见行为且准备随版发布，已同步更新 `releases/changelog.json`（或留待发版批次合并）

## 自动化门禁验证
- [ ] `npm run typecheck && npm run lint`
- [ ] `npm run test:unit && npm run test:contract && npm run test:golden && npm run test:pbt && npm run test:dst`
- [ ] `node scripts/loop/validate-changelog.mjs`
- [ ] `npm run build`
- [ ] 现有客户端界面改动已跑新号、图集和弹窗检查，另验实际受影响路径

## 玩家操作与实测结果
<!-- 说明起始状态、操作、结果和第一处断点。标明预置存档、调试跳转或其他干预。涉及存档请说明旧档与重进结果。 -->

## 真浏览器截图（UI / 视觉改动必填）
<!-- 请附上 960×560 舞台（或 /updates 桌面 + 390px 手机端）修改前后对比截图；若是 AI 辅助编写，请说明独立复核者、复走的路径与未验部分。 -->

## 受保护契约路径说明
<!-- 若修改了 .acceptance/layers.json 中 protect 列表（package.json / tsconfig*.json / eslint.config.* / tests/**），请说明理由；未修改可留空。 -->

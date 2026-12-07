## 改动摘要
<!-- 用 1~3 句话说明本次 PR 做了什么、为什么这样改。 -->

关联 Issue：<!-- 例如 Closes #12（无则写 N/A） -->

## 改动类型
- [ ] `feat`：新功能 / 原版玩法或精灵还原
- [ ] `fix`：Bug 修复 / 布局遮挡 / 文案净屏
- [ ] `docs`：文档 / 考古资料 / 规格书
- [ ] `refactor`：重构（不改变行为）
- [ ] `chore`：构建 / CI / 工程脚本

## 5 条铁律自查
- [ ] 忠实 2012–2014 原版风格与设定（未擅自加入违背原版的魔改）
- [ ] 面向 10 岁真实玩家：无开发者术语（`SQLite/WebSocket/409/CDN/API/重构` 等）与元叙事禁词
- [ ] 舞台内未使用 `backdrop-filter: blur(...)` 或原生 UI emoji 冒充图标
- [ ] 无明文密钥、Token、私有 IP、内网主机名或本机绝对路径（`/Users/...`）
- [ ] 若改动了玩家可见行为且准备随版发布，已同步更新 `releases/changelog.json`（或留待发版批次合并）

## 自动化门禁验证
- [ ] `npm run typecheck && npm run lint`
- [ ] `npm run test:unit && npm run test:contract && npm run test:golden && npm run test:pbt && npm run test:dst`
- [ ] `node scripts/loop/validate-changelog.mjs`
- [ ] `npm run build`
- [ ] （仅 UI/布局改动）`node scripts/verify-ftue-bbox.mjs` 全绿

## 真浏览器截图（UI / 视觉改动必填）
<!-- 请附上 960×560 舞台（或 /updates 桌面 + 390px 手机端）修改前后对比截图；若是 AI 辅助编写，请确保已通过独立视角或人工实机看图验收。 -->

## 受保护契约路径说明
<!-- 若修改了 .acceptance/layers.json 中 protect 列表（package.json / tsconfig*.json / eslint.config.* / tests/**），请说明理由；未修改可留空。 -->

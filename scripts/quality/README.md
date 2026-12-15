# 游戏回归与质量检查

在仓库根目录运行。与原五层网并行保留，测试依赖单独锁定。使用 Node 22.18 或更新的 22.x，首次安装执行

```sh
npm ci --no-audit --no-fund
npm ci --prefix scripts/quality --ignore-scripts --no-audit --no-fund
npm run build
npm run lint -- --max-warnings=0
set -o pipefail
node --experimental-strip-types --import ./scripts/quality/hooks.mjs --test --test-timeout=120000 --test-concurrency=4 --test-reporter=tap 'scripts/quality/**/*.test.mjs' | node scripts/quality/check-tap.mjs
```

## 发布要求

发布检查按全仓验收。四项覆盖率必须全部达到 100%，严格变异检出率必须大于 95%，Lint 不允许有警告。旧版和 V2 预览都保留。增量命令仅用于定位回归，不能替代全仓检查。未到线时，即使原五层网、自动化试玩和独立审查已通过，也不得发版。

默认从本机 `.shots/quality/coverage` 和 `.shots/quality/mutation` 读取同一份代码的完整报告。放在其它目录时可向发布预检传入 `SNJLW_COVERAGE_DIR` 和 `SNJLW_MUTATION_DIR`，验收范围始终为全仓。

## 测量范围

全仓包含 `src`、`server`、`shared` 中所有 JS、TS、JSX、TSX，含旧页面、V2、数据表和服务端脚本。声明文件不执行。未加载的文件保留零命中，空模块不会增加分母。Istanbul 在编译前插桩，按整数检查行、语句、函数、分支是否全部执行。

```sh
node --max-old-space-size=8192 scripts/quality/cover.mjs --v2 --html --jobs 4
node --max-old-space-size=12288 scripts/quality/mutate.mjs --jobs 4
node scripts/quality/check-results.mjs
```

覆盖率默认运行原有和新增的 Node 测试。`--integration` 加入临时库和服务端验证，`--browser` 再加入本机 Chromium 的注册、首捕、重登、图鉴与弹窗回归，`--v2` 还访问旧版预览页。浏览器只采集已执行的代码，画面仍须独立验收。浏览器回归要求已构建并且检查端口空闲。

变异使用 StrykerJS 的默认变异算子，每个测试文件独立启动 Node。先在未启用变异时运行所有用例，再按实际覆盖选出要重跑的文件。仅统计真实触发后被测试检出的变异，严格要求 `Killed × 100 > 全部变异 × 95`。超时、未覆盖、存活都不计检出。忽略、运行错误或未完成会阻止通过。浏览器脚本的覆盖不会折算为变异检出。

## 与线上版本比较

将基线替换为实际部署提交。下面用 v0.4.13 举例，命令会保留全仓覆盖报告并单独检查变更。

```sh
base=5b36760916ac9400e8c118bea6df514bb8787d04
node --max-old-space-size=8192 scripts/quality/cover.mjs --base "$base" --gate changed --v2 --html --jobs 4 --out .shots/quality/release-coverage
node --max-old-space-size=12288 scripts/quality/mutate.mjs --base "$base" --jobs 4 --out .shots/quality/release-mutation
node scripts/quality/check-results.mjs --base "$base" --coverage .shots/quality/release-coverage --mutation .shots/quality/release-mutation
```

按 Git 零上下文差异取新增和修改的源代码行。覆盖率按可执行行、语句起点、函数声明和分支各路径的起点归属，变异由 Stryker 依据源文件行范围选择。删除行、类型和 CSS 没有可执行计数。覆盖率仅传 `--base` 时照常检查全仓，`--gate changed` 必须同时指定基线并保留完整文件清单。变异指定 `--base` 时只生成变更范围的变异。

`check-results.mjs` 校验两份报告和当前源代码、测试文件、变更范围是否一致，并按原始变异状态重新计分。不能将旧版本的高分沿用到新提交。检查程序只读报告，不会发布游戏。

报告在 `.shots/quality` 下，最新覆盖率看 `run.json`，变异看 `result.json`。每次运行都生成独立目录，摘要里的 `reportDir` 指向本次的 `coverage-summary.json`、`diff.json` 或 `mutation.json`。核对 `status` 为 `complete` 且 `ok` 为真，并检查命令退出码。重复运行会保留之前的原始证据。输入变化、测试失败、跳过或空跑都会报错。`--inspect` 仅观察差距，仍记录是否达标。`--dry` 只验证变异基线。`--file` 与 `--suite` 可重复，用于局部排查，不代表完整版本的结果。

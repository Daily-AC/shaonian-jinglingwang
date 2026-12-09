---
category: save-architecture
last-reviewed: 2026-12-09
status: accepted
---

# ADR-002：纯线上网游存档架构调研与三阶段演进路线

## 背景
《少年精灵王》已从早期单机原型演进为纯线上联机页游：账号单活顶号（`SESSION_REPLACED` + `tabLock`）、19 项零点配额与重置券（`server/quota/`）、菜地/孵蛋/温泉统一计时（`/api/timers/*`）、官方与里程碑邮件（`/api/mails/*`）、好友/名片/串门/全服榜单（`v0.4.5`）以及 15 项经济/抽卡/精灵培育服务端权威动作（`server/actions/`，`v0.4.6`）均已服务端化。

然而，主存档载体（精灵、背包、任务、坐标等）此前仍保留着单机时代的“本地整档缓存（`localStorage` `snjlw_save_v1:u_<uid>`）+ 离线待传对账（`snjlw_pending_sync:u_<uid>`）”骨架，带来了四类系统性隐患：
1. **双真源分叉与静默覆写风险**：换设备、多标签页、或运营后台人工补宠/修复后，旧浏览器的本地缓存会在选角或自动保存时与云端产生分叉；只要前端引用同步出现疏漏，旧缓存就会以新版本号把云端档覆写回退。
2. **选服页旧档困惑**：即使云端被锁保护，选角加载旧本地档并在选服页挂横幅，仍容易让未留意提示的玩家进入旧画面并触发保存暂停。
3. **主线程卡顿与序列化放大**：高活跃账号（700+ 精灵）整份存档达数百 KB，每次走路/10 秒计时/切后台都同步 `JSON.stringify` 写入 `localStorage` 且全量上传，负担随仓库增长线性放大。
4. **缺少业务审计流水**：放生、消耗、捕捉等高风险写操作混在全量快照覆盖里，玩家误放生时只能从定时冷备中手工比对恢复。

## 行业存档架构调研结论

### 三类主流形态对比
| 形态 | 典型代表 | 核心机制 | 对本项目的启示 |
| :--- | :--- | :--- | :--- |
| **本地整档（纯单机）** | 塞尔达、星露谷、空洞骑士 | 整份状态序列化落盘（临时文件 + `fsync` + 原子 `rename`）+ 滚动多代备份 + 校验和；云同步冲突采用进游戏前强阻断二选一 | 适合离线游玩刚需；对联网/排行榜/客服补发游戏，“允许本地覆写云端”极易引发误覆盖与回档作弊 |
| **服务端分表（商业网游）** | 原神、赛尔号、洛克王国、魔兽 | 无客户端“存档文件”概念；拆角色/背包/精灵/任务表 + 原子指令（RPC）+ 不可变资产流水（Audit Ledger）+ 运维改库联动踢线 | 纯线上游戏的理想终态，但全量重写成本高，应按资产风险分批迁移 |
| **混合架构（弱联网 H5）** | 独立联机页游、小游戏 | 经济/抽卡/榜单服务端化，普通进度整档同步 | 最忌同时保留“离线本地存档裁决”与“服务端直改库”两套并存真源 |

### 业界六条通用工程原则
1. **单一权威真源（Single Source of Truth）**：纯线上游戏联网选角 100% 读云端，绝不让历史本地缓存参与裁决；断网时通过重连遮罩暂停产出，不制造离线分叉。
2. **原子写入与滚动容灾**：服务端数据库采用事务 + 乐观锁（`expectedVersion`），配合自动化每日冷备与校验。
3. **只存最小事实，不存派生值**：持久化物种、等级、经验、IV/EV、技能 ID 与旗标；面板六维、战力、显示文案一律按最新配置表计算。
4. **显式 `schemaVersion` 链式迁移**：所有结构演进通过纯函数、幂等迁移器兼容旧档，缺失字段兜底默认值。
5. **冷热分离与异步落盘**：大存档避免阻塞主线程同步写本地存储；高频低价值状态（坐标、时长）与高价值资产（精灵、货币）分离同步节奏。
6. **状态表 + 不可变流水双轨**：高危资产变更同步记录审计日志与软删除回收站，让误操作可自救、客服排查可精确到秒。

## 决策：本项目三阶段演进路线

在保持单机 Node.js + `node:sqlite` 轻量栈、**不引入 Redis/微服务等过重设施**的前提下，确立 **「纯云端权威 + 分步指令化 + 最终精灵拆表」** 的三阶段演进路线：

### 阶段一：纯云端唯一真源（已落地）
目标：彻底拔除单机 `localStorage` 存档遗产与离线分叉路径，改动可控、立即消除旧缓存覆写隐患。
- **业务存档完全内存化**：`App.tsx` 移除全部运行期 `saveSlot` / `loadSaveStore` / `deleteSlot` / `createPendingSyncStore` / `readPendingSync` 读写；当前会话 3 槽容器仅存在于内存（`slotEntryFlow.ts`），彻底省去每次操作/走路/退后台对数百 KB JSON 的同步 `localStorage` 序列化。
- **历史缓存自动清扫**：`fetchMe`、`onAuthSuccess`、`onSelectSlot` 与 `onLogout` 主动调用 `clearUserLocalCache(uid)`，自动清掉老玩家浏览器中遗留的 `snjlw_save_v1:u_<uid>` 与 `snjlw_pending_sync:u_<uid>`；仅保留 1 字节纯 UI 偏好 `snjlw_ui_last_slot:u_<uid>` 记录上次选中的槽位书签。
- **选角 100% 云端权威**：`onSelectSlot` 统一走 `applyCloudSlotToSync`，始终以 `GET /api/save/:slot` 返回为唯一真相，选服页不再出现任何本地旧档冲突横幅。
- **选角卡外观/队伍直出**：`GET /api/saves` 的 `SaveSlotSummary` 增补可选的 `gender`、`equippedCostumeId`、`followUid`、`partyPreview`（最多 6 只），无本地缓存、新设备或隐身窗口也能完整渲染角色形象与同行伙伴。
- **断网重连守卫**：世界内断网、保存离线或公共地图联机持续断开（滚动更新期间除外）时，弹出非破坏性重连遮罩并暂停离线写入（`updateSave` / 走路 / 10 秒时长 / 切图 / 泡汤 / 领邮件 / 权威动作），支持自动恢复与一键「立即重新连接」，从源头杜绝离线分叉。
- **运维改库配套**：`AppDatabase.replaceUserSessions(userId)` 支持将目标账号全部活跃会话标为 `replaced`，人工改库恢复数据后可一并强制旧端锁屏重登。

### 阶段二：剩余高危写操作指令化 + 资产流水与防误放生（后续规划）
承接 `v0.4.6` 已落地的 15 项 `/api/actions/*` 经济/抽卡/培育权威动作，继续把剩余高风险路径收口到服务端：
1. **精灵防误触与放生回收站（最高优先级）**：
   - 新增服务端放生接口 `/api/actions/pet/release`，同时支持精灵「上锁/星标保护」（100 级/异色/已锁定不可直接放生）。
   - 放生进入**软删除回收站（保留 7 天）**，玩家可在仓库回收站自主找回，从根源消灭人工捞备份恢复。
2. **邮件系统支持精灵附件**：
   - `player_mails` 扩展可选精灵附件字段，运营补宠/活动发宠全部走系统邮件原子领取，不再手工编辑线上 `saves.payload_json`。
3. **补齐剩余资产写接口 + 不可变流水表 `asset_ledger`**：
   - 将野生捕捉入库、BOSS/传说首胜结算、道具消耗与普通进化逐步接入 `/api/actions/*`。
   - 新增 `asset_ledger(id, user_id, slot_index, action_type, delta_json, before_version, after_version, created_at)`，所有核心货币与精灵变动落不可变流水，支撑异常排查与一键回溯。
4. **冷热分离轻量同步**：
   - 将走路坐标、游玩时长、新手引导步数、当前地图等低价值高频字段拆为轻量 `PATCH /api/save/:slot/meta`（百字节级），不再因移动或计时整包上传数百 KB 精灵列表。

### 阶段三：精灵数据从 `payload_json` 拆表（中长期演进）
当阶段二接口基本收口后，将 `saves.payload_json` 中体积最大的 `party + storage` 拆为 SQLite 独立表 `user_pets`：
- 表结构要点：`uid (PK)`、`user_id`、`slot_index`、`location ('party' | 'storage' | 'released')`、`party_order`、`species_id`、`level`、`cp`、`locked`、`deleted_at`、`payload_json`（单宠属性）。
- 收益：
  - 捕捉 = 单行 `INSERT`，升级/吃果 = 单行 `UPDATE`，放生 = 更新 `location='released', deleted_at=...`；
  - 全服战力榜、图鉴榜、训练师名片可直接走 SQL 索引聚合，避免反序列化全服大 JSON；
  - 仍完全运行在现有单机 `node:sqlite` WAL 模式下，零新增运维组件。

## 兼容与约束
- **保留纯函数与离线工具导出**：`src/engine/save.ts`（含 `exportSaveJson` / `importSaveJson` 与单测夹具函数）及 `src/engine/pendingSync.ts` 的导出保持兼容，不破坏受保护测试契约（`tests/unit/engine.test.ts`、`tests/unit/offline_refresh.test.ts`、`tests/pbt/save_and_battle.test.ts`）。
- **保持 409 兜底安全网**：虽然单活顶号与纯云端加载已大幅降低冲突概率，运行期 `PUT /api/save/:slot` 与 `/api/actions/*` 仍保留乐观锁 `expectedVersion` 与顶部「加载最新进度」单向切换条，作为最后一道防线。

## 本文档不写什么
- 具体 HTTP 请求体字段定义 → `shared/protocol.ts`、`server/actions/routes.ts`
- 线上玩家公告与版本发布明细 → `releases/changelog.json`
- 具体故障复盘日志与单次数据恢复记录 → 对应会话记录与运维备份

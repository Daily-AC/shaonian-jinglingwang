---
category: save-architecture
last-reviewed: 2026-12-10
---

# ADR-002：纯线上云端唯一权威存档，移除运行期 localStorage 整档缓存

## 决定
在单机 Node.js + `node:sqlite` 栈内确立云端唯一权威存档：运行期业务存档完全内存化，选角与读写 100% 以服务端为准，断网弹出重连遮罩并暂停离线写入；后续高危资产写操作继续收口到 `/api/actions/*` 权威指令。

## 毙掉的方案
- **保留 `localStorage` 本地整档 + 离线待传对账**：换设备、多标签或运营补发后必然双真源分叉，旧缓存以新版本号覆写云端档，且 700+ 精灵整档同步序列化拖慢主线程。
- **引入 Redis / 微服务分库**：对当前单机体量过度设计，显著增加运维复杂度。

## 不可逆红线
- 绝不允许客户端 `localStorage` 存档参与云端裁决（仅保留 1 字节 `snjlw_ui_last_slot:u_<uid>` 书签；登录/选角主动清理老玩家的 `snjlw_save_v1` 和 `snjlw_pending_sync`）。
- 保留乐观锁 `expectedVersion`（409 兜底）以及 `src/engine/save.ts` / `src/engine/pendingSync.ts` 的纯函数导出以兼容受保护测试契约。
- 运维手工改库后必须调用 `AppDatabase.replaceUserSessions(userId)` 强制旧端锁屏重登。

## 机检守卫与细节去处
- 受保护契约测试：`tests/unit/engine.test.ts`、`tests/unit/offline_refresh.test.ts`、`tests/pbt/save_and_battle.test.ts`。
- 协议与权威指令真源：`shared/protocol.ts`、`server/actions/`、`src/engine/slotEntryFlow.ts`。

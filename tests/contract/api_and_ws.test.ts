/**
 * 《少年精灵王》L2 契约测试：真实 SQLite + 真实 HTTP/WS 服务器（port: 0）
 * 覆盖：注册/登录/登出/鉴权、409/401/413/429、存档 CRUD 与跨会话持久化、WS 同图同步/切图/4001 顶号/断线清幽灵、静态 SPA 缓存头。
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

import { createAppServer, type AppServerInstance } from '../../server/app.ts';
import type { ServerWsMessage } from '../../shared/protocol.ts';
import { createFreshSave } from '../../src/engine/save.ts';

class WsMessageQueue {
  private readonly queue: ServerWsMessage[] = [];
  private readonly waiters: Array<{
    predicate: (msg: ServerWsMessage) => boolean;
    resolve: (msg: ServerWsMessage) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(ws: WebSocket) {
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerWsMessage;
      const idx = this.waiters.findIndex((w) => w.predicate(msg));
      if (idx >= 0) {
        const waiter = this.waiters.splice(idx, 1)[0];
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.resolve(msg);
        }
        return;
      }
      this.queue.push(msg);
    });
  }

  next(
    predicate: (msg: ServerWsMessage) => boolean = () => true,
    timeoutMs = 3000,
  ): Promise<ServerWsMessage> {
    const queuedIdx = this.queue.findIndex(predicate);
    if (queuedIdx >= 0) {
      const hit = this.queue.splice(queuedIdx, 1)[0];
      if (hit) return Promise.resolve(hit);
    }
    return new Promise<ServerWsMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        const wIdx = this.waiters.findIndex((w) => w.resolve === resolve);
        if (wIdx >= 0) this.waiters.splice(wIdx, 1);
        reject(new Error(`Timed out waiting for WS message (${timeoutMs}ms)`));
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  drain(): ServerWsMessage[] {
    return this.queue.splice(0, this.queue.length);
  }
}

async function openWs(
  url: string,
  headers?: Record<string, string>,
): Promise<{ ws: WebSocket; q: WsMessageQueue }> {
  const ws = new WebSocket(url, headers ? { headers } : undefined);
  const q = new WsMessageQueue(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
    ws.once('unexpected-response', (_req, res) => {
      reject(new Error(`HTTP_${res.statusCode ?? 0}`));
    });
  });
  return { ws, q };
}

function extractCookieValue(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, '缺少 Set-Cookie 响应头');
  const firstPart = setCookieHeader.split(';')[0];
  assert.ok(firstPart && firstPart.startsWith('snjlw_sid='));
  return firstPart;
}

describe('L2 契约测试：Auth / SQLite 存档 / WS Presence / 静态资源服务', () => {
  let tmpDir: string;
  let app: AppServerInstance;
  let baseUrl: string;
  let wsUrl: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-l2-'));
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>SNJLW</body></html>');
    fs.writeFileSync(path.join(distDir, 'assets', 'app-123.js'), 'console.log("ok");');

    app = createAppServer({
      dbPath: path.join(tmpDir, 'test.sqlite'),
      distDir,
      port: 0,
      host: '127.0.0.1',
      rateLimitMax: 100,
    });
    const info = await app.listen(0, '127.0.0.1');
    baseUrl = info.url;
    wsUrl = `ws://127.0.0.1:${info.port}/ws`;
  });

  after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('静态 SPA 缓存头、路由回退与缺失资源 404', async () => {
    const rootRes = await fetch(`${baseUrl}/`);
    assert.equal(rootRes.status, 200);
    assert.equal(rootRes.headers.get('cache-control'), 'no-cache');
    assert.ok((await rootRes.text()).includes('SNJLW'));

    const assetRes = await fetch(`${baseUrl}/assets/app-123.js`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');

    const spaRes = await fetch(`${baseUrl}/world`);
    assert.equal(spaRes.status, 200);
    assert.equal(spaRes.headers.get('cache-control'), 'no-cache');

    const missingRes = await fetch(`${baseUrl}/assets/missing.png`);
    assert.equal(missingRes.status, 404);
  });

  test('Auth 全链路：注册、重复 409、账号/趣丸号登录、401、代理感知 Secure Cookie、/me、登出', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean };
    assert.equal(health.ok, true);

    const meAnon = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(meAnon.status, 200);
    assert.deepEqual(await meAnon.json(), { authenticated: false, user: null, slots: [] });

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'TrainerOne', password: 'Password123' }),
    });
    assert.equal(regRes.status, 201);
    const setCookieHttp = regRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookieHttp.includes('HttpOnly'));
    assert.ok(setCookieHttp.includes('SameSite=Lax'));
    assert.equal(setCookieHttp.includes('Secure'), false, '明文 HTTP localhost 不应加 Secure');

    const regData = (await regRes.json()) as {
      user: { id: number; quwanId: string; username: string };
      slots: unknown[];
      token: string;
    };
    assert.match(regData.user.quwanId, /^[1-9]\d{7}$/);
    assert.equal(regData.slots.length, 3);
    const cookie = extractCookieValue(setCookieHttp);

    // 重复用户名 -> 409
    const dupRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'trainerone', password: 'Password123' }),
    });
    assert.equal(dupRes.status, 409);

    // 携带 Cookie 访问 /api/auth/me（不得回传 token）
    const meAuth = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal(meAuth.status, 200);
    const meBody = (await meAuth.json()) as Record<string, unknown>;
    assert.equal(meBody.authenticated, true);
    assert.equal('token' in meBody, false);

    // 使用趣丸号登录 + x-forwarded-proto: https 验证 Secure Cookie
    const loginQid = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ identifier: regData.user.quwanId, password: 'Password123' }),
    });
    assert.equal(loginQid.status, 200);
    const httpsCookie = loginQid.headers.get('set-cookie') ?? '';
    assert.ok(httpsCookie.includes('; Secure'));

    // 错误密码 -> 401
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'TrainerOne', password: 'WrongPassword' }),
    });
    assert.equal(badLogin.status, 401);

    // 登出后 Cookie 失效
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logoutRes.status, 200);

    const meAfterLogout = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.deepEqual(await meAfterLogout.json(), { authenticated: false, user: null, slots: [] });

    const savesAfterLogout = await fetch(`${baseUrl}/api/saves`, { headers: { Cookie: cookie } });
    assert.equal(savesAfterLogout.status, 401);
  });

  test('存档 CRUD、409 乐观锁冲突、新会话跨端恢复与删除', async () => {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'SaveHero', password: 'Password123' }),
    });
    assert.equal(reg.status, 201);
    const cookie1 = extractCookieValue(reg.headers.get('set-cookie'));

    const fresh = createFreshSave(0, '源深小星', 'M', '0001 源深镇', 'youyalu', '10082014');
    const put1 = await fetch(`${baseUrl}/api/save/0`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ save: fresh, expectedVersion: 0 }),
    });
    assert.equal(put1.status, 200);
    const put1Body = (await put1.json()) as { version: number };
    assert.equal(put1Body.version, 1);

    const updatedSave = { ...fresh, pearls: 9876, mapId: 'shanbei' as const };
    const put2 = await fetch(`${baseUrl}/api/save/0`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ save: updatedSave, expectedVersion: 1 }),
    });
    assert.equal(put2.status, 200);
    assert.equal(((await put2.json()) as { version: number }).version, 2);

    // 过期 expectedVersion: 1 -> 409 并返回服务端快照
    const conflictRes = await fetch(`${baseUrl}/api/save/0`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ save: { ...fresh, pearls: 111 }, expectedVersion: 1 }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictBody = (await conflictRes.json()) as {
      error: string;
      serverVersion: number;
      save: { pearls: number };
    };
    assert.equal(conflictBody.error, 'VERSION_CONFLICT');
    assert.equal(conflictBody.serverVersion, 2);
    assert.equal(conflictBody.save.pearls, 9876);

    // 全新独立会话重新登录并读取存档
    const login2 = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'SaveHero', password: 'Password123' }),
    });
    assert.equal(login2.status, 200);
    const cookie2 = extractCookieValue(login2.headers.get('set-cookie'));

    const getRes = await fetch(`${baseUrl}/api/save/0`, { headers: { Cookie: cookie2 } });
    assert.equal(getRes.status, 200);
    const loaded = (await getRes.json()) as { version: number; save: { pearls: number; mapId: string } };
    assert.equal(loaded.version, 2);
    assert.equal(loaded.save.pearls, 9876);
    assert.equal(loaded.save.mapId, 'shanbei');

    const delRes = await fetch(`${baseUrl}/api/save/0`, {
      method: 'DELETE',
      headers: { Cookie: cookie2 },
    });
    assert.equal(delRes.status, 200);
    const afterDel = await fetch(`${baseUrl}/api/save/0`, { headers: { Cookie: cookie2 } });
    assert.equal(afterDel.status, 404);
  });

  test('413 请求体上限拦截与 429 滑动窗口限流', async () => {
    const authTooBig = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'abc', password: 'x'.repeat(70 * 1024) }),
    });
    assert.equal(authTooBig.status, 413);

    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'LimitUser', password: 'Password123' }),
    });
    const cookie = extractCookieValue(reg.headers.get('set-cookie'));

    const saveTooBig = await fetch(`${baseUrl}/api/save/0`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ padding: 'z'.repeat(2_200_000) }),
    });
    assert.equal(saveTooBig.status, 413);

    // 独立限流器测试实例（max = 3）
    let clockMs = 1_000_000;
    const limitedApp = createAppServer({
      dbPath: ':memory:',
      distDir: path.join(tmpDir, 'dist'),
      rateLimitMax: 3,
      rateLimitWindowMs: 60_000,
      heartbeatIntervalMs: 0,
      now: () => clockMs,
    });
    const limitedInfo = await limitedApp.listen(0, '127.0.0.1');
    try {
      for (let i = 0; i < 3; i++) {
        const r = await fetch(`${limitedInfo.url}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: 'noone', password: 'wrong' }),
        });
        assert.equal(r.status, 401);
      }
      const blocked = await fetch(`${limitedInfo.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'noone', password: 'wrong' }),
      });
      assert.equal(blocked.status, 429);
      assert.ok(Number(blocked.headers.get('retry-after')) >= 1);

      clockMs += 61_000;
      const recovered = await fetch(`${limitedInfo.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'noone', password: 'wrong' }),
      });
      assert.equal(recovered.status, 401);
    } finally {
      await limitedApp.close();
    }
  });

  test('WS Phase 1：未鉴权 401 拒绝、同图可见/移动隔离、切图广播、4001 顶号与强断零幽灵', async () => {
    // 1. 未鉴权 WS 握手必须返回 401
    await assert.rejects(
      () => openWs(wsUrl),
      (err: Error) => err.message === 'HTTP_401',
    );

    // 注册 3 个独立用户 A / B / C
    const regUser = async (username: string) => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'Password123' }),
      });
      assert.equal(res.status, 201);
      const cookie = extractCookieValue(res.headers.get('set-cookie'));
      const data = (await res.json()) as { user: { id: number }; token: string };
      return { userId: data.user.id, playerId: `u_${data.user.id}`, cookie, token: data.token };
    };

    const userA = await regUser('WsAlpha');
    const userB = await regUser('WsBeta');
    const userC = await regUser('WsGamma');

    const connA = await openWs(wsUrl, { Cookie: userA.cookie });
    const connB = await openWs(wsUrl, { Authorization: `Bearer ${userB.token}` });
    const connC = await openWs(wsUrl, { Cookie: userC.cookie });

    const welcomeA = await connA.q.next((m) => m.type === 'welcome');
    assert.equal(welcomeA.type, 'welcome');
    assert.equal(welcomeA.playerId, userA.playerId);
    await connB.q.next((m) => m.type === 'welcome');
    await connC.q.next((m) => m.type === 'welcome');

    // A、B 进入 shanbei，C 进入 home
    connA.ws.send(
      JSON.stringify({
        type: 'join_map',
        mapId: 'shanbei',
        x: 300,
        y: 380,
        facing: 'right',
        dirY: 'f',
        moving: false,
        nickname: '训练师A',
        avatar: { gender: 'M', costumeId: 'starter_cap' },
      }),
    );
    const snapA = await connA.q.next((m) => m.type === 'map_snapshot');
    assert.equal(snapA.type, 'map_snapshot');
    assert.equal(snapA.players.length, 0, '快照不得包含自己');

    connB.ws.send(
      JSON.stringify({
        type: 'join_map',
        mapId: 'shanbei',
        x: 420,
        y: 390,
        facing: 'left',
        dirY: 'f',
        moving: false,
        nickname: '训练师B',
        avatar: { gender: 'F', costumeId: 'cute_duck' },
      }),
    );
    const snapB = await connB.q.next((m) => m.type === 'map_snapshot');
    assert.equal(snapB.type, 'map_snapshot');
    assert.equal(snapB.players.length, 1);
    assert.equal(snapB.players[0]?.playerId, userA.playerId);

    const joinedForA = await connA.q.next((m) => m.type === 'player_joined');
    assert.equal(joinedForA.type, 'player_joined');
    assert.equal(joinedForA.player.playerId, userB.playerId);

    connC.ws.send(
      JSON.stringify({
        type: 'join_map',
        mapId: 'home',
        x: 470,
        y: 390,
        facing: 'right',
        dirY: 'f',
        moving: false,
        nickname: '训练师C',
        avatar: { gender: 'M', costumeId: 'cool_guy' },
      }),
    );
    await connC.q.next((m) => m.type === 'map_snapshot');

    // A 移动 -> 仅 B 收到，A 与 C 均不收到
    connA.ws.send(
      JSON.stringify({
        type: 'move',
        mapId: 'shanbei',
        x: 350,
        y: 395,
        facing: 'right',
        dirY: 'f',
        moving: true,
        seq: 1,
      }),
    );
    const movedForB = await connB.q.next((m) => m.type === 'player_moved');
    assert.equal(movedForB.type, 'player_moved');
    assert.equal(movedForB.playerId, userA.playerId);
    assert.equal(movedForB.x, 350);
    assert.equal(connA.q.drain().some((m) => m.type === 'player_moved'), false);
    assert.equal(connC.q.drain().some((m) => m.type === 'player_moved'), false);

    // B 切换地图至 home -> A 收到 player_left，C 收到 player_joined，B 收到 home 快照含 C
    connB.ws.send(
      JSON.stringify({
        type: 'join_map',
        mapId: 'home',
        x: 200,
        y: 350,
        facing: 'right',
        dirY: 'f',
        moving: false,
        nickname: '训练师B',
        avatar: { gender: 'F', costumeId: 'cute_duck' },
      }),
    );
    const leftForA = await connA.q.next((m) => m.type === 'player_left');
    assert.deepEqual(leftForA, { type: 'player_left', mapId: 'shanbei', playerId: userB.playerId });

    const snapBHome = await connB.q.next((m) => m.type === 'map_snapshot');
    assert.equal(snapBHome.type, 'map_snapshot');
    assert.equal(snapBHome.mapId, 'home');
    assert.equal(snapBHome.players.length, 1);
    assert.equal(snapBHome.players[0]?.playerId, userC.playerId);

    const joinedForC = await connC.q.next((m) => m.type === 'player_joined');
    assert.equal(joinedForC.type, 'player_joined');
    assert.equal(joinedForC.player.playerId, userB.playerId);

    // A 在新标签页重连 -> 旧连接收到 4001 关闭码
    const closedPromise = new Promise<number>((resolve) => {
      connA.ws.once('close', (code) => resolve(code));
    });
    const connA2 = await openWs(wsUrl, { Cookie: userA.cookie });
    const oldCloseCode = await closedPromise;
    assert.equal(oldCloseCode, 4001);
    await connA2.q.next((m) => m.type === 'welcome');

    // B 强行断开连接 -> C 立即收到 player_left，地图无幽灵残留
    connB.ws.terminate();
    const leftForC = await connC.q.next((m) => m.type === 'player_left');
    assert.deepEqual(leftForC, { type: 'player_left', mapId: 'home', playerId: userB.playerId });
    assert.equal(app.hub.getMapPlayers('home').length, 1);

    connA2.ws.close(1000);
    connC.ws.close(1000);
  });
});

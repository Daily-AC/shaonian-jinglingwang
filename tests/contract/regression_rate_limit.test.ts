/**
 * 《少年精灵王》Gate 2 回归契约测试（L2）：
 * 1. 轮换 X-Forwarded-For / X-Real-IP 对同一账号连续失败登录仍触发 429 限流。
 * 2. PUT /api/save/0 传入残缺 SaveSlot 返回 400。
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createAppServer, type AppServerInstance } from '../../server/app.ts';
import { createFreshSave } from '../../src/engine/save.ts';

describe('Gate 2 回归 L2：Auth 限流防绕过 & 残缺存档 400 拦截', () => {
  let app: AppServerInstance;
  let baseUrl: string;
  let clockMs = 2_000_000;

  before(async () => {
    app = createAppServer({
      dbPath: ':memory:',
      rateLimitMax: 3,
      rateLimitWindowMs: 60_000,
      heartbeatIntervalMs: 0,
      now: () => clockMs,
    });
    const info = await app.listen(0, '127.0.0.1');
    baseUrl = info.url;
  });

  after(async () => {
    await app.close();
  });

  test('轮换 X-Forwarded-For 请求头对同一账号连续错误登录仍触发 429', async () => {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '198.51.100.10',
      },
      body: JSON.stringify({ username: 'TargetTrainer', password: 'CorrectPass#1' }),
    });
    assert.equal(regRes.status, 201);

    // 攻击者每次更换 X-Forwarded-For（且即使同时换 X-Real-IP）对同一目标账号爆破
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `203.0.113.${10 + i}`,
          'X-Real-IP': `198.51.100.${50 + i}`,
        },
        body: JSON.stringify({ identifier: 'TargetTrainer', password: `WrongPass_${i}` }),
      });
      assert.equal(res.status, 401);
    }

    const blocked = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.99',
        'X-Real-IP': '198.51.100.99',
      },
      body: JSON.stringify({ identifier: 'targettrainer', password: 'WrongPass_final' }),
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);

    // 窗口过期后恢复可用
    clockMs += 61_000;
    const recovered = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '198.51.100.100',
      },
      body: JSON.stringify({ identifier: 'TargetTrainer', password: 'CorrectPass#1' }),
    });
    assert.equal(recovered.status, 200);
  });

  test('PUT /api/save/0 拒绝缺少 daily/stats/storage 的残缺存档并返回 400', async () => {
    clockMs += 61_000;
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '198.51.100.201',
      },
      body: JSON.stringify({ username: 'SaveCheckUser', password: 'Password123' }),
    });
    assert.equal(regRes.status, 201);
    const { token } = (await regRes.json()) as { token: string };

    const valid = createFreshSave(0, '校验训练师', 'M', '0001 源深镇', 'youyalu', '10082014');
    const partial: Record<string, unknown> = { ...valid };
    delete partial.daily;
    delete partial.stats;

    const putRes = await fetch(`${baseUrl}/api/save/0`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ save: partial, expectedVersion: 0 }),
    });
    assert.equal(putRes.status, 400);
  });
});

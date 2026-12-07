import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import {
  createFreshSave,
  ensureV3State,
  getVirtualDayKey,
  refreshDailyIfNeeded,
} from '../../src/engine/save.ts';
import { SaveSyncManager } from '../../src/engine/saveSync.ts';

describe('regression: defensive save hydration & walking position sync', () => {
  test('ensureV3State + refreshDailyIfNeeded handles partial legacy save missing daily/stats/storage/species arrays', () => {
    const base = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
    const partial = {
      version: base.version,
      slotIndex: base.slotIndex,
      quwanId: base.quwanId,
      playerName: base.playerName,
      gender: base.gender,
      serverName: base.serverName,
      createdAt: base.createdAt,
      updatedAt: base.updatedAt,
      playSeconds: base.playSeconds,
      mapId: base.mapId,
      pos: { x: 312, y: 404 },
      stamina: 80,
      maxStamina: 100,
      pearls: 2000,
      stamps: 0,
      honor: 120,
      reputation: 60,
      party: base.party,
      followUid: base.followUid,
      starterId: base.starterId,
      equippedCostumeId: base.equippedCostumeId,
      questIndex: 0,
    } as unknown as SaveSlot;

    const hydrated = ensureV3State(partial);
    assert.ok(hydrated.daily);
    assert.equal(hydrated.daily.dateKey, getVirtualDayKey(hydrated));
    assert.deepEqual(hydrated.daily.quizAnsweredIds, []);
    assert.ok(hydrated.stats);
    assert.equal(hydrated.stats.battlesWon, 0);
    assert.deepEqual(hydrated.stats.bossesDefeated, []);
    assert.deepEqual(hydrated.storage, []);
    assert.deepEqual(hydrated.seenSpecies, []);
    assert.deepEqual(hydrated.caughtSpecies, []);
    assert.ok(hydrated.v3);

    const refreshed = refreshDailyIfNeeded(hydrated);
    assert.equal(refreshed.daily.dateKey, getVirtualDayKey(refreshed));
    assert.equal(refreshed.pos.x, 312);
    assert.equal(refreshed.pos.y, 404);

    // Also verify stale daily dateKey resets cleanly on partial saves
    const stale = ensureV3State({
      ...partial,
      daily: {
        dateKey: '2020-01-01',
        signedIn: true,
        thermometerClaimed: true,
        constellationStars: 2,
        illusionLeft: 0,
        ivAttemptsLeft: 1,
        natureAttemptsLeft: 1,
        guaranteedCatchesLeft: 1,
        quizAnsweredIds: ['q1'],
      },
    } as unknown as SaveSlot);
    const rolled = refreshDailyIfNeeded(stale);
    assert.equal(rolled.daily.dateKey, getVirtualDayKey(rolled));
    assert.equal(rolled.daily.signedIn, false);
    assert.equal(rolled.daily.illusionLeft, 3);
    assert.equal(rolled.stamina, 100);
  });

  test('SaveSyncManager scheduleSave + flushSaveNow + flushOnUnload persists walking position updates', async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; keepalive: boolean; body: any }> = [];
    let serverVersion = 1;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({
        url,
        method: init?.method ?? 'GET',
        keepalive: Boolean(init?.keepalive),
        body,
      });
      serverVersion += 1;
      return new Response(
        JSON.stringify({
          version: serverVersion,
          updatedAt: '2026-12-07T09:20:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const sync = new SaveSyncManager();
      sync.setEnabled(true);
      sync.setSlotVersion(0, 1);

      const walked1 = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
      walked1.mapId = 'shanbei';
      walked1.pos = { x: 356, y: 418 };

      sync.scheduleSave(walked1);
      const ok = await sync.flushSaveNow();
      assert.equal(ok, true);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, '/api/save/0');
      assert.equal(calls[0].method, 'PUT');
      assert.equal(calls[0].keepalive, false);
      assert.equal(calls[0].body.expectedVersion, 1);
      assert.deepEqual(calls[0].body.save.pos, { x: 356, y: 418 });
      assert.equal(sync.getSnapshot().status, 'synced');
      assert.equal(sync.getSnapshot().versions[0], 2);

      // Clean state should not trigger an extra unload PUT
      assert.equal(sync.flushOnUnload(walked1), false);
      assert.equal(calls.length, 1);

      // Subsequent walking coordinates should trigger keepalive PUT on unload
      const walked2: SaveSlot = {
        ...walked1,
        pos: { x: 488, y: 422 },
      };
      sync.scheduleSave(walked2);
      const triggered = sync.flushOnUnload(walked2);
      assert.equal(triggered, true);

      // Wait a microtask for keepalive fetch promise resolution
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(calls.length, 2);
      assert.equal(calls[1].keepalive, true);
      assert.equal(calls[1].body.expectedVersion, 2);
      assert.deepEqual(calls[1].body.save.pos, { x: 488, y: 422 });
      assert.equal(sync.getSnapshot().versions[0], 3);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

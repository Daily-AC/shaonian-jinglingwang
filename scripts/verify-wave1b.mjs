#!/usr/bin/env node
/**
 * Wave 1B Red-Team Adversarial, Benchmark & Acceptance Verification Suite.
 *
 * Verifies:
 * 1. Mega-saves (778 / 1,500 / 4,000 pets) + legacy missing-field saves: SNJW eliminates 413,
 *    lossless roundtrip, single-step SNJD <= 256B, GET /api/saves summary_json fast path.
 * 2. 256B species bitmap (1..2048 incl. #522 zhugeliang / #523 simayi) + unknown string overflow.
 * 3. Go interop flags bit3=0x08 CanonicalJSON SNJW + SNJD end-to-end.
 * 4. SQLite AFTER UPDATE OF payload_json anti-drift trigger.
 * 5. Server-authoritative field protection (windchimeFestival, v4.rift.claimedMask,
 *    v4.qol.camp.lastClaimAt) + post-restore X-State-Hash anti-409 loop.
 * 6. Red-team attacks: zip bomb (declared & real inflate), CRC32 corruption, prototype pollution,
 *    412 SLOT_RETIRED before 409 (zero leak), dual-match idempotency (200 dedupe vs 409 conflict),
 *    422 PATCH_VERIFY_FAILED, 415 UNSUPPORTED_MEDIA_TYPE.
 * 7. Client SaveSyncManager: delta-first PATCH, 422 -> SNJW fallback, 415 -> JSON downgrade,
 *    32 KiB early active flush, 48 KiB keepalive hard cap, adoptServerVersion safety, ADR-002 zero localStorage.
 * 8. Client Telemetry SDK standalone gzip <= 5.0 KB, 256-slot SoA ring, <= 16 KiB UTF-8 sendBeacon,
 *    X-Telemetry-Cfg 3-tier circuit breaker, fence/secret scrubbing, POST /api/t spool 0 SQLite writes
 *    + sqlite mode 8/8 FTUE funnel compatibility.
 *
 * Run: node --experimental-strip-types scripts/verify-wave1b.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { build as esbuildBundle } from 'esbuild';

import {
  CONTENT_TYPE_DELTA_BIN,
  CONTENT_TYPE_SNAPSHOT_BIN,
} from '../shared/protocol.ts';
import {
  SNJD_FLAG_DEFLATE,
  SNJD_HEADER_BYTES,
  SNJW_FLAG_DEFLATE,
  SNJW_HEADER_BYTES,
  canonicalEquals,
  computeStateHashHex,
  crc32,
  decodeSnapshot,
  encodeDelta,
  encodeGoInteropSNJD,
  encodeGoInteropSNJW,
  encodeSnapshot,
  hydrateLegacySave,
  sanitizePetInvariants,
} from '../shared/saveCodec/index.ts';
import {
  LEGACY_EVENT_CODES,
  TELEMETRY_CODES,
} from '../shared/telemetryTaxonomy.ts';
import { createAppServer } from '../server/app.ts';
import { createSpriteInstance } from '../src/engine/core.ts';
import {
  SAVE_SYNC_EARLY_FLUSH_DELTA_BYTES,
  SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES,
  SaveSyncManager,
} from '../src/engine/saveSync.ts';
import {
  MAX_BEACON_BYTES,
  createTelemetry,
  scrub,
} from '../src/engine/telemetrySdk.ts';

const results = [];
const metrics = {};

async function check(name, fn) {
  const t0 = performance.now();
  await fn();
  const ms = Math.round((performance.now() - t0) * 10) / 10;
  results.push({ name, ok: true, ms });
  console.log(`PASS  ${name} (${ms}ms)`);
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTestPet(i, speciesPool) {
  const speciesId = speciesPool[i % speciesPool.length];
  const crown = ((i % 5) + 1);
  return {
    uid: `store_${i}`,
    speciesId,
    level: (i % 100) + 1,
    exp: (i * 137) % 50000,
    gender: i % 2 === 0 ? 'M' : 'F',
    hp: 40 + (i % 180),
    ivs: {
      hp: (i * 3) % 32,
      atk: (i * 5) % 32,
      def: (i * 7) % 32,
      spatk: (i * 11) % 32,
      spdef: (i * 13) % 32,
      spd: (i * 17) % 32,
    },
    evs: i % 4 === 0
      ? { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 }
      : { hp: i % 252, atk: (i * 2) % 252, def: 0, spatk: 0, spdef: 0, spd: 0 },
    nature: ['平常', '勇敢', '大胆', '冷静', '开朗'][i % 5],
    crownGrade: crown,
    isShiny: crown === 5 || i % 19 === 0,
    skillIds: ['tackle', 'ember', 'water_gun', 'quick_attack'].slice(0, (i % 4) + 1),
    skillPps: { tackle: 35, ember: 25, water_gun: 25, quick_attack: 30 },
    learnedSkillIds: ['tackle', 'ember', 'water_gun', 'quick_attack'].slice(0, (i % 4) + 1),
    charms: [null, null, null, null, null, null],
    friendship: (i * 7) % 255,
    caughtMap: '11号公路',
    caughtDate: '214-03-04',
    ...(i % 10 === 0
      ? {
          rf: {
            gen: 1,
            pA: 'huoxintu',
            pB: 'shuiyuehu',
            passives: ['flame_core'],
            affixes: [{ id: 'crit_up', lv: 2 }],
            mut: 1,
            awake: 0,
          },
        }
      : {}),
  };
}

function makeMegaSave(baseSave, petCount) {
  const pool = [
    'youyalu', 'huoxintu', 'boboxiong', 'zhugeliang', 'simayi',
    'shuiyuehu', 'nanguawawa', 'meicaolu',
  ];
  const storage = [];
  for (let i = 0; i < petCount; i++) {
    storage.push(makeTestPet(i, pool));
  }
  return {
    ...baseSave,
    storage,
    seenSpecies: [...new Set([...baseSave.seenSpecies, 'zhugeliang', 'simayi', 'custom_event_sprite_x'])],
    caughtSpecies: [...new Set([...baseSave.caughtSpecies, 'zhugeliang', 'simayi', 'collab_alpha'])],
    v4: {
      ver: 1,
      essence: 420,
      riftCoins: 88,
      domainShards: { fire: 12, water: 7 },
      fusion: { count: 5, pity: 3, unlockedBitset: 'AAAA', recent: [[4, 522, 1001]] },
      tower: { bestFloor: 18, bestScore: 4200, meta: { atk: 2 }, run: null },
      chain: { target: 'huoxintu', streak: 7, best: 12, anomalies: 1 },
      rift: { seasonId: '2026-S1', bossId: 'zhugeliang', dmg: 12000, hits: 3, claimedMask: 0 },
      qol: { speed: 4, autoSkill: true, camp: { lastClaimAt: 0, petUids: ['store_0'], lv: 2 } },
    },
  };
}

async function registerAndCreateSlot(baseUrl, username, slotIndex = 0) {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Password123!' }),
  });
  assert.equal(regRes.status, 201);
  const regData = await regRes.json();
  const token = regData.token;
  const authHeaders = { Authorization: `Bearer ${token}` };

  const createRes = await fetch(`${baseUrl}/api/save/${slotIndex}/create`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      playerName: '测试勇者',
      gender: 'M',
      serverName: '0001 源深镇',
      starterId: 'huoxintu',
    }),
  });
  assert.equal(createRes.status, 201);
  const stateHash = createRes.headers.get('x-state-hash');
  assert.match(stateHash ?? '', /^[0-9a-f]{16}$/);
  const createData = await createRes.json();
  return { user: regData.user, token, authHeaders, save: createData.save, version: createData.version, stateHash };
}

async function main() {
  const tmpDir = makeTempDir('snjlw-wave1b-');
  const dbPath = path.join(tmpDir, 'main.sqlite');
  const spoolDir = path.join(tmpDir, 'obs-spool');

  const app = createAppServer({
    dbPath,
    spoolDir,
    telemetrySink: 'spool',
    rateLimitMax: 500,
    telemetryRateLimitMax: 500,
  });
  const { url: baseUrl } = await app.listen(0, '127.0.0.1');

  try {
    // ==================== 1. Mega-saves (778 / 1,500 / 4,000 pets) + SNJD <= 256B ====================
    await check('mega_saves_778_1500_4000_eliminate_413_and_delta_le_256b', async () => {
      const { authHeaders, save: baseSave, version: v1 } = await registerAndCreateSlot(baseUrl, 'mega_tester_1', 0);

      let curVer = v1;
      const tierStats = {};
      for (const count of [778, 1500, 4000]) {
        const mega = makeMegaSave(baseSave, count);
        const rawJsonBytes = Buffer.byteLength(JSON.stringify({ save: mega, expectedVersion: curVer }), 'utf8');
        const tEnc = performance.now();
        const snap = encodeSnapshot(mega);
        const encMs = Math.round((performance.now() - tEnc) * 100) / 100;

        // 4000-pet raw JSON exceeds 2 MiB (would HTTP 413 on old JSON PUT), whereas SNJW succeeds!
        if (count === 4000) {
          assert.ok(rawJsonBytes > 2 * 1024 * 1024, `expected 4000-pet JSON > 2MiB, got ${rawJsonBytes}`);
          const oldJsonRes = await fetch(`${baseUrl}/api/save/0`, {
            method: 'PUT',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ save: mega, expectedVersion: curVer }),
          });
          assert.equal(oldJsonRes.status, 413, 'Legacy JSON PUT on 4000-pet save must hit 413');
        }

        const tPut = performance.now();
        const putRes = await fetch(`${baseUrl}/api/save/0`, {
          method: 'PUT',
          headers: {
            ...authHeaders,
            'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
            'X-Expected-Version': String(curVer),
            'X-State-Hash': snap.stateHashHex,
          },
          body: snap.frame,
        });
        const putMs = Math.round((performance.now() - tPut) * 100) / 100;
        assert.equal(putRes.status, 200, `SNJW PUT for ${count} pets must succeed`);
        const putData = await putRes.json();
        const srvHash = putRes.headers.get('x-state-hash');
        assert.equal(srvHash, snap.stateHashHex);
        curVer = putData.version;

        // Binary GET roundtrip
        const getRes = await fetch(`${baseUrl}/api/save/0`, {
          headers: { ...authHeaders, Accept: CONTENT_TYPE_SNAPSHOT_BIN },
        });
        assert.equal(getRes.status, 200);
        assert.equal(getRes.headers.get('content-type'), CONTENT_TYPE_SNAPSHOT_BIN);
        assert.equal(getRes.headers.get('x-state-hash'), srvHash);
        const binBuf = new Uint8Array(await getRes.arrayBuffer());
        const decoded = decodeSnapshot(binBuf);
        assert.ok(canonicalEquals(decoded.save, mega), `Lossless roundtrip failed for ${count} pets`);

        // Single-step SNJD PATCH (move + pearls + 1 pet EXP/HP)
        const nextParty = [...mega.party];
        nextParty[0] = { ...nextParty[0], exp: nextParty[0].exp + 42, hp: Math.max(1, nextParty[0].hp - 5) };
        const stepped = {
          ...mega,
          pos: { x: 512.25, y: 408.5 },
          pearls: mega.pearls + 150,
          playSeconds: mega.playSeconds + 30,
          updatedAt: new Date(Date.now() + 30_000).toISOString(),
          party: nextParty,
        };
        const delta = encodeDelta(mega, stepped, { expectedVersion: curVer });
        assert.ok(
          delta.frame.byteLength <= 256,
          `Single-step SNJD for ${count}-pet save was ${delta.frame.byteLength}B (> 256B)`,
        );

        const tPatch = performance.now();
        const patchRes = await fetch(`${baseUrl}/api/save/0`, {
          method: 'PATCH',
          headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
          body: delta.frame,
        });
        const patchMs = Math.round((performance.now() - tPatch) * 100) / 100;
        assert.equal(patchRes.status, 200);
        const patchData = await patchRes.json();
        assert.equal(patchRes.headers.get('x-state-hash'), delta.targetHashHex);
        curVer = patchData.version;

        // Verify GET /api/saves summary_json fast path returns exact metadata
        const savesRes = await fetch(`${baseUrl}/api/saves`, { headers: authHeaders });
        assert.equal(savesRes.status, 200);
        assert.equal(savesRes.headers.get('x-save-protocol'), 'snjlw-bin-v2');
        const savesData = await savesRes.json();
        assert.equal(savesData.slots[0].version, curVer);
        assert.equal(savesData.slots[0].pearls, stepped.pearls);

        tierStats[`pets_${count}`] = {
          jsonBytes: rawJsonBytes,
          snjwBytes: snap.frame.byteLength,
          ratio: Math.round((rawJsonBytes / snap.frame.byteLength) * 100) / 100,
          snjdBytes: delta.frame.byteLength,
          encodeMs: encMs,
          putMs,
          patchMs,
        };
      }
      metrics.megaSaves = tierStats;
    });

    // ==================== 2. 256B bitmap (#522/#523) + overflow + missing-field legacy save ====================
    await check('bitmap_2048_and_overflow_and_legacy_missing_fields_roundtrip', async () => {
      const partialLegacy = {
        slotIndex: 1,
        quwanId: '88001234',
        playerName: '回归老玩家',
        gender: 'F',
        starterId: 'youyalu',
        party: [createSpriteInstance('zhugeliang', 50, { isStarter: true })],
        seenSpecies: ['zhugeliang', 'simayi', 'youyalu', 'mystery_future_species_9999'],
        caughtSpecies: ['zhugeliang', 'simayi', 'mystery_future_species_9999'],
        // missing v3, missing v4, missing daily, missing stats, plus custom unknown root key
        legacyCustomField: { note: 'preserve-me', count: 7 },
      };
      const hydrated = hydrateLegacySave(partialLegacy, '2026-12-16');
      const snap = encodeSnapshot(hydrated);
      const dec = decodeSnapshot(snap.frame);
      // seenSpecies / caughtSpecies are canonicalized to bitmap + sorted overflow set order;
      // every other field is byte-for-byte identical, and second roundtrip is strictly identical.
      assert.deepEqual(new Set(dec.save.seenSpecies), new Set(hydrated.seenSpecies));
      assert.deepEqual(new Set(dec.save.caughtSpecies), new Set(hydrated.caughtSpecies));
      assert.ok(
        canonicalEquals(
          { ...dec.save, seenSpecies: [], caughtSpecies: [] },
          { ...hydrated, seenSpecies: [], caughtSpecies: [] },
        ),
      );
      const dec2 = decodeSnapshot(encodeSnapshot(dec.save).frame);
      assert.ok(canonicalEquals(dec2.save, dec.save));
      assert.ok(dec.save.caughtSpecies.includes('zhugeliang'));
      assert.ok(dec.save.caughtSpecies.includes('simayi'));
      assert.ok(dec.save.caughtSpecies.includes('mystery_future_species_9999'));
      assert.deepEqual(dec.save.legacyCustomField, { note: 'preserve-me', count: 7 });
      assert.equal(dec.save.v4, undefined, 'Legacy save keeps v4 undefined (zero overhead)');
    });

    // ==================== 3. Go interop bit3=0x08 CanonicalJSON SNJW + SNJD ====================
    await check('go_interop_bit3_canonical_json_snjw_and_snjd', async () => {
      const { authHeaders, save, version } = await registerAndCreateSlot(baseUrl, 'go_interop_user', 0);
      const updated1 = { ...save, pearls: save.pearls + 500 };
      const goSnjw = encodeGoInteropSNJW(updated1);
      const putRes = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PUT',
        headers: {
          ...authHeaders,
          'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
          'X-Expected-Version': String(version),
        },
        body: goSnjw.frame,
      });
      assert.equal(putRes.status, 200);
      const putData = await putRes.json();

      const updated2 = { ...updated1, pearls: updated1.pearls + 777, stamps: updated1.stamps + 3 };
      const goSnjd = encodeGoInteropSNJD(updated1, updated2, { expectedVersion: putData.version });
      const patchRes = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: goSnjd.frame,
      });
      assert.equal(patchRes.status, 200);
      const getJson = await (await fetch(`${baseUrl}/api/save/0`, { headers: authHeaders })).json();
      assert.equal(getJson.save.pearls, updated2.pearls);
      assert.equal(getJson.save.stamps, updated2.stamps);
    });

    // ==================== 4. Dual-column anti-drift SQLite trigger ====================
    await check('sqlite_anti_drift_trigger_invalidates_bin_on_legacy_json_update', async () => {
      const { user, authHeaders, save, version } = await registerAndCreateSlot(baseUrl, 'drift_guard_user', 0);
      const next = { ...save, pearls: 4444 };
      const delta = encodeDelta(save, next, { expectedVersion: version });
      const pRes = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: delta.frame,
      });
      assert.equal(pRes.status, 200);

      const rawDb = app.db.getRawDb();
      const beforeRow = rawDb
        .prepare('SELECT payload_bin, state_hash, summary_json, last_write_id FROM saves WHERE user_id = ? AND slot_index = 0')
        .get(user.id);
      assert.ok(beforeRow.payload_bin instanceof Uint8Array);
      assert.ok(typeof beforeRow.state_hash === 'string' && beforeRow.state_hash.length === 16);
      assert.ok(typeof beforeRow.summary_json === 'string');
      assert.ok(typeof beforeRow.last_write_id === 'string');

      // Direct legacy SQL update on payload_json only (simulates mail/visit/manual SQL)
      const manualSave = { ...next, pearls: 99999 };
      rawDb
        .prepare('UPDATE saves SET pearls = ?, payload_json = ? WHERE user_id = ? AND slot_index = 0')
        .run(99999, JSON.stringify(manualSave), user.id);

      const afterTriggerRow = rawDb
        .prepare('SELECT payload_bin, state_hash, summary_json, last_write_id, last_write_hash FROM saves WHERE user_id = ? AND slot_index = 0')
        .get(user.id);
      assert.equal(afterTriggerRow.payload_bin, null, 'Trigger must NULL payload_bin on legacy JSON write');
      assert.equal(afterTriggerRow.state_hash, null, 'Trigger must NULL state_hash');
      assert.equal(afterTriggerRow.summary_json, null, 'Trigger must NULL summary_json');
      assert.equal(afterTriggerRow.last_write_id, null, 'Trigger must NULL last_write_id');
      assert.equal(afterTriggerRow.last_write_hash, null, 'Trigger must NULL last_write_hash');

      // Binary GET must re-materialize from payload_json (zero stale drift!)
      const binGet = await fetch(`${baseUrl}/api/save/0`, {
        headers: { ...authHeaders, Accept: CONTENT_TYPE_SNAPSHOT_BIN },
      });
      assert.equal(binGet.status, 200);
      const binSave = decodeSnapshot(new Uint8Array(await binGet.arrayBuffer())).save;
      assert.equal(binSave.pearls, 99999);
      const newHash = binGet.headers.get('x-state-hash');
      const newVer = Number(binGet.headers.get('x-save-version'));

      // Next SNJD delta based on newly materialized state succeeds & re-populates payload_bin
      const afterDeltaSave = { ...manualSave, pearls: 100500 };
      const delta2 = encodeDelta(manualSave, afterDeltaSave, { expectedVersion: newVer });
      assert.equal(delta2.baseHashHex, newHash);
      const p2 = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: delta2.frame,
      });
      assert.equal(p2.status, 200);
      const rematRow = rawDb
        .prepare('SELECT payload_bin, state_hash, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
        .get(user.id);
      assert.ok(rematRow.payload_bin instanceof Uint8Array);
      assert.equal(rematRow.state_hash, delta2.targetHashHex);
      assert.ok(typeof rematRow.summary_json === 'string');
    });

    // ==================== 5. Server-authoritative fields + X-State-Hash anti-409 loop ====================
    await check('authoritative_field_guard_and_final_state_hash_no_409_loop', async () => {
      const { user, authHeaders, save } = await registerAndCreateSlot(baseUrl, 'auth_guard_user', 0);

      // Seed server-authoritative fields directly in SQLite (simulating server action endpoints)
      const seeded = {
        ...save,
        flags: { ...save.flags, windchimeFestival: 'v1:granted_2026' },
        v4: {
          ver: 1,
          essence: 10,
          riftCoins: 5,
          domainShards: {},
          fusion: { count: 0, pity: 0, unlockedBitset: '', recent: [] },
          tower: { bestFloor: 1, bestScore: 100, meta: {}, run: null },
          chain: { target: '', streak: 0, best: 0, anomalies: 0 },
          rift: { seasonId: '2026-S1', bossId: 'simayi', dmg: 500, hits: 1, claimedMask: 7 },
          qol: { speed: 2, autoSkill: false, camp: { lastClaimAt: 1700000123, petUids: [], lv: 1 } },
        },
      };
      app.db
        .getRawDb()
        .prepare('UPDATE saves SET payload_json = ? WHERE user_id = ? AND slot_index = 0')
        .run(JSON.stringify(seeded), user.id);

      // Drive real SaveSyncManager against live HTTP server
      const origFetch = globalThis.fetch;
      globalThis.fetch = (input, init) => {
        const u = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
        const headers = new Headers(init?.headers ?? {});
        headers.set('Authorization', authHeaders.Authorization);
        return origFetch(u, { ...init, headers });
      };

      try {
        const mgr = new SaveSyncManager();
        mgr.setEnabled(true);
        const authoritativeUpdates = [];
        mgr.setAuthoritativeUpdateHandler((slotIdx, overrides) => {
          authoritativeUpdates.push({ slotIdx, overrides });
        });

        const loadedRes = await origFetch(`${baseUrl}/api/save/0`, {
          headers: { ...authHeaders, Accept: CONTENT_TYPE_SNAPSHOT_BIN },
        });
        const loadedSave = decodeSnapshot(new Uint8Array(await loadedRes.arrayBuffer())).save;
        const loadedVer = Number(loadedRes.headers.get('x-save-version'));
        const loadedHash = loadedRes.headers.get('x-state-hash');
        mgr.setSlotVersion(0, loadedVer);
        mgr.markCloudLoaded(loadedSave, loadedVer, loadedHash);
        mgr.markLoadedClean(loadedSave);

        // Client attempts to tamper all 3 server-owned fields
        const tampered = {
          ...loadedSave,
          pearls: loadedSave.pearls + 100,
          flags: { ...loadedSave.flags, windchimeFestival: 'FORGED_BY_CLIENT' },
          v4: {
            ...loadedSave.v4,
            rift: { ...loadedSave.v4.rift, claimedMask: 999 },
            qol: { ...loadedSave.v4.qol, camp: { lastClaimAt: 0 } },
          },
        };
        const ok1 = await mgr.flushSave(tampered);
        assert.equal(ok1, true);
        assert.equal(authoritativeUpdates.length, 1);
        assert.equal(authoritativeUpdates[0].overrides.windchimeFestival, 'v1:granted_2026');
        assert.equal(authoritativeUpdates[0].overrides.v4RiftClaimedMask, 7);
        assert.equal(authoritativeUpdates[0].overrides.v4QolCampLastClaimAt, 1700000123);

        // Verify DB preserved authoritative fields while applying player's pearls change
        const storedAfterTamper = app.db.getSaveSlot(user.id, 0).save;
        assert.equal(storedAfterTamper.pearls, loadedSave.pearls + 100);
        assert.equal(storedAfterTamper.flags.windchimeFestival, 'v1:granted_2026');
        assert.equal(storedAfterTamper.v4.rift.claimedMask, 7);
        assert.equal(storedAfterTamper.v4.qol.camp.lastClaimAt, 1700000123);

        // Next save (after applying authoritative overrides) MUST succeed on 1st PATCH with ZERO 409!
        const cleanNext = {
          ...storedAfterTamper,
          pearls: storedAfterTamper.pearls + 200,
        };
        let saw409 = false;
        const spyFetch = globalThis.fetch;
        globalThis.fetch = async (...args) => {
          const r = await spyFetch(...args);
          if (r.status === 409) saw409 = true;
          return r;
        };
        const ok2 = await mgr.flushSave(cleanNext);
        assert.equal(ok2, true);
        assert.equal(saw409, false, 'Post-restore X-State-Hash must prevent any 409 loop');
        assert.equal(app.db.getSaveSlot(user.id, 0).save.pearls, loadedSave.pearls + 300);
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    // ==================== 6. Red-team attacks ====================
    await check('red_team_zip_bomb_crc_proto_412_before_409_idempotency_422_415', async () => {
      const { authHeaders, save, version } = await registerAndCreateSlot(baseUrl, 'redteam_user', 0);

      // 6a. Declared uncompressed > 2MiB zip bomb on SNJW & SNJD
      const validSnap = encodeSnapshot(save);
      const declaredBombSnjw = new Uint8Array(validSnap.frame);
      new DataView(declaredBombSnjw.buffer).setUint32(12, 3 * 1024 * 1024, true);
      const rBomb1 = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN, 'X-Expected-Version': String(version) },
        body: declaredBombSnjw,
      });
      assert.equal(rBomb1.status, 400);

      // 6b. Real inflate bomb: declared 1 MiB, actually compresses 5 MiB of zeros into ~5 KiB!
      const hugeZeros = Buffer.alloc(5 * 1024 * 1024, 0);
      const bombBody = new Uint8Array(zlib.deflateRawSync(hugeZeros, { level: 9 }));
      const realBombFrame = new Uint8Array(SNJW_HEADER_BYTES + bombBody.length);
      realBombFrame.set([0x53, 0x4e, 0x4a, 0x57], 0);
      const bdv = new DataView(realBombFrame.buffer);
      bdv.setUint16(4, 2, true);
      bdv.setUint16(6, SNJW_FLAG_DEFLATE, true);
      bdv.setUint32(8, 1, true);
      bdv.setUint32(12, 1024 * 1024, true); // lies: claims 1 MiB, actually inflates to 5 MiB
      bdv.setUint32(16, crc32(bombBody), true);
      bdv.setUint32(20, 0, true);
      realBombFrame.set(bombBody, SNJW_HEADER_BYTES);
      const rBomb2 = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN, 'X-Expected-Version': String(version) },
        body: realBombFrame,
      });
      assert.equal(rBomb2.status, 400);
      assert.equal((await rBomb2.json()).error, 'UNCOMPRESSED_LIMIT_EXCEEDED');

      // 6c. CRC32 bit-flip corruption on SNJW & SNJD
      const badCrcSnjw = new Uint8Array(validSnap.frame);
      badCrcSnjw[badCrcSnjw.length - 1] ^= 0xff;
      const rCrc1 = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN, 'X-Expected-Version': String(version) },
        body: badCrcSnjw,
      });
      assert.equal(rCrc1.status, 400);
      assert.equal((await rCrc1.json()).error, 'CRC_MISMATCH');

      const d1 = encodeDelta(save, { ...save, pearls: save.pearls + 10 }, { expectedVersion: version });
      const badCrcSnjd = new Uint8Array(d1.frame);
      badCrcSnjd[badCrcSnjd.length - 1] ^= 0x01;
      const rCrc2 = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: badCrcSnjd,
      });
      assert.equal(rCrc2.status, 400);
      assert.equal((await rCrc2.json()).error, 'DELTA_CRC_MISMATCH');

      // 6d. Prototype pollution in SNJW bit3 JSON & SNJD bit3 JSON
      const protoJson = Buffer.from('{"__proto__":{"polluted":true},"slotIndex":0}', 'utf8');
      const protoSnjw = new Uint8Array(SNJW_HEADER_BYTES + protoJson.length);
      protoSnjw.set([0x53, 0x4e, 0x4a, 0x57], 0);
      const pdv = new DataView(protoSnjw.buffer);
      pdv.setUint16(4, 2, true);
      pdv.setUint16(6, 1 << 3, true); // bit3 JSON body
      pdv.setUint32(8, 1, true);
      pdv.setUint32(12, protoJson.length, true);
      pdv.setUint32(16, crc32(protoJson), true);
      pdv.setUint32(20, 0, true);
      protoSnjw.set(protoJson, SNJW_HEADER_BYTES);
      const rProto = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN, 'X-Expected-Version': String(version) },
        body: protoSnjw,
      });
      assert.equal(rProto.status, 400);
      assert.equal(({}).polluted, undefined);

      // 6e. TargetHash mismatch -> 422 PATCH_VERIFY_FAILED
      const badTarget = new Uint8Array(d1.frame);
      badTarget[24] ^= 0xff; // flip targetHash byte (header isn't covered by body CRC)
      const r422 = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: badTarget,
      });
      assert.equal(r422.status, 422);
      assert.equal((await r422.json()).error, 'PATCH_VERIFY_FAILED');

      // 6f. 415 UNSUPPORTED_MEDIA_TYPE on PATCH with JSON
      const r415 = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(r415.status, 415);

      // 6g. Dual-match idempotency: same clientWriteId + same targetHash -> 200 deduped;
      //     same clientWriteId + DIFFERENT targetHash -> 409 IDEMPOTENCY_CONFLICT!
      const pOk = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: d1.frame,
      });
      assert.equal(pOk.status, 200);
      const pOkData = await pOk.json();
      assert.equal(pOkData.version, version + 1);

      const pRetry = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: d1.frame,
      });
      assert.equal(pRetry.status, 200);
      const pRetryData = await pRetry.json();
      assert.equal(pRetryData.deduped, true);
      assert.equal(pRetryData.version, pOkData.version);

      // Forged delta reusing d1.clientWriteIdBytes with different pearls (+9999 instead of +10)
      const forgedSameId = encodeDelta(
        save,
        { ...save, pearls: save.pearls + 9999 },
        { expectedVersion: version, clientWriteId: d1.clientWriteIdBytes },
      );
      const pForged = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: forgedSameId.frame,
      });
      assert.equal(pForged.status, 409);
      assert.equal((await pForged.json()).error, 'IDEMPOTENCY_CONFLICT');

      // 6h. 412 SLOT_RETIRED MUST fire strictly BEFORE 409 and NEVER leak replacement role!
      const listBeforeDel = await (await fetch(`${baseUrl}/api/saves`, { headers: authHeaders })).json();
      const delRes = await fetch(`${baseUrl}/api/save/0`, {
        method: 'DELETE',
        headers: { ...authHeaders, 'If-Match': listBeforeDel.slots[0].deleteTag },
      });
      assert.equal(delRes.status, 200);

      // Create brand-new replacement role B in slot 0 (with a secret name that must NEVER leak!)
      const createB = await fetch(`${baseUrl}/api/save/0/create`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerName: '新角色绝密名',
          gender: 'F',
          serverName: '0001 源深镇',
          starterId: 'youyalu',
        }),
      });
      assert.equal(createB.status, 201);

      // Replay old role A's SNJD delta (even with matching version!) -> 412 SLOT_RETIRED, zero leak!
      const staleDeltaRoleA = encodeDelta(
        save,
        { ...save, pearls: 77777 },
        { expectedVersion: 3 },
      );
      const r412Delta = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
        body: staleDeltaRoleA.frame,
      });
      assert.equal(r412Delta.status, 412);
      const r412DeltaText = await r412Delta.text();
      assert.ok(r412DeltaText.includes('SLOT_RETIRED'));
      assert.ok(!r412DeltaText.includes('新角色绝密名'), '412 response must NEVER leak replacement role');

      // Replay old role A's SNJW snapshot -> 412 SLOT_RETIRED, zero leak!
      const r412Put = await fetch(`${baseUrl}/api/save/0`, {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN, 'X-Expected-Version': '3' },
        body: validSnap.frame,
      });
      assert.equal(r412Put.status, 412);
      const r412PutText = await r412Put.text();
      assert.ok(r412PutText.includes('SLOT_RETIRED'));
      assert.ok(!r412PutText.includes('新角色绝密名'));
    });

    // ==================== 7. Client SaveSyncManager fallback, 32KiB flush, 48KiB cap, ADR-002 ====================
    await check('client_savesync_422_fallback_415_downgrade_32k_early_flush_48k_cap_adr002', async () => {
      const { authHeaders, save, version, stateHash } = await registerAndCreateSlot(baseUrl, 'client_mgr_user', 0);

      // Track localStorage writes (ADR-002 strictly requires 0!)
      let lsWrites = 0;
      const origWin = globalThis.window;
      globalThis.window = {
        setTimeout,
        clearTimeout,
        localStorage: {
          getItem: () => null,
          setItem: () => { lsWrites++; },
          removeItem: () => { lsWrites++; },
        },
      };
      const origFetch = globalThis.fetch;

      try {
        // 7a. 422 on PATCH -> auto-fallback to SNJW PUT -> 200
        let patchCalls = 0;
        let binPutCalls = 0;
        let jsonPutCalls = 0;
        let inject422Once = true;
        let inject415 = false;
        let lastKeepaliveSeen = null;

        globalThis.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : String(input);
          const headers = new Headers(init.headers ?? {});
          headers.set('Authorization', authHeaders.Authorization);
          const ct = (headers.get('content-type') || '').toLowerCase();
          lastKeepaliveSeen = Boolean(init.keepalive);

          if (init.method === 'PATCH' && ct.includes('delta+bin')) {
            patchCalls++;
            if (inject415) {
              return new Response(JSON.stringify({ error: 'UNSUPPORTED_MEDIA_TYPE' }), {
                status: 415,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            if (inject422Once) {
              inject422Once = false;
              return new Response(JSON.stringify({ error: 'PATCH_VERIFY_FAILED' }), {
                status: 422,
                headers: { 'Content-Type': 'application/json' },
              });
            }
          }
          if (init.method === 'PUT' && ct.includes('save+bin')) binPutCalls++;
          if (init.method === 'PUT' && ct.includes('application/json')) jsonPutCalls++;
          return origFetch(url, { ...init, headers });
        };

        const mgr = new SaveSyncManager();
        mgr.setEnabled(true);
        mgr.setSlotVersion(0, version);
        mgr.markCloudLoaded(save, version, stateHash);
        mgr.markLoadedClean(save);

        // First flush: PATCH hits 422 -> auto-falls back to SNJW PUT -> succeeds!
        const s1 = { ...save, pearls: save.pearls + 111 };
        assert.equal(await mgr.flushSave(s1), true);
        assert.equal(patchCalls, 1);
        assert.equal(binPutCalls, 1);
        assert.equal(jsonPutCalls, 0);

        // Second flush: baseline re-established -> normal PATCH delta!
        const s2 = { ...s1, pearls: s1.pearls + 222 };
        assert.equal(await mgr.flushSave(s2), true);
        assert.equal(patchCalls, 2);
        assert.equal(binPutCalls, 1);

        // 7b. adoptServerVersion without stateHash clears baseline -> sends SNJW snapshot (zero 409!)
        const s3 = { ...s2, pearls: s2.pearls + 300 };
        mgr.adoptServerVersion(0, mgr.getSnapshot().versions[0], s2); // no stateHash
        assert.equal(await mgr.flushSave(s3), true);
        assert.equal(binPutCalls, 2, 'Missing stateHash on adoptServerVersion must resync via SNJW');

        // 7c. 32 KiB early active flush trigger
        const bigStorageAdd = Array.from({ length: 900 }, (_, i) => makeTestPet(10000 + i, ['huoxintu', 'youyalu']));
        const sBigDelta = { ...s3, storage: [...s3.storage, ...bigStorageAdd] };
        const probeDelta = encodeDelta(s3, sBigDelta, {
          expectedVersion: mgr.getSnapshot().versions[0],
          compress: false,
        });
        assert.ok(probeDelta.frame.byteLength >= SAVE_SYNC_EARLY_FLUSH_DELTA_BYTES, 'Test delta must exceed 32 KiB');
        const patchBeforeEarly = patchCalls;
        mgr.scheduleSave(sBigDelta);
        // Wait briefly for immediate early flush (well under 1200ms debounce!)
        await new Promise((r) => setTimeout(r, 150));
        assert.equal(patchCalls, patchBeforeEarly + 1, '32 KiB delta must trigger immediate early PATCH flush');

        // 7d. 48 KiB keepalive hard cap: small delta uses keepalive: true; > 48 KiB delta refuses keepalive: true
        const smallUnload = { ...sBigDelta, pearls: sBigDelta.pearls + 5 };
        assert.equal(await mgr.flushSave(smallUnload, { keepalive: true }), true);
        assert.equal(lastKeepaliveSeen, true, 'Small SNJD delta must use keepalive: true');

        const anomalies = [];
        mgr.setSyncTelemetryHandlers({ onAnomaly: (a) => anomalies.push(a) });
        const hugeUnloadPets = Array.from({ length: 1400 }, (_, i) => makeTestPet(20000 + i, ['zhugeliang', 'simayi']));
        const hugeUnload = { ...smallUnload, storage: [...smallUnload.storage, ...hugeUnloadPets] };
        const probeHuge = encodeDelta(smallUnload, hugeUnload, {
          expectedVersion: mgr.getSnapshot().versions[0],
          compress: false,
        });
        assert.ok(probeHuge.frame.byteLength > SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES);
        assert.equal(await mgr.flushSave(hugeUnload, { keepalive: true }), true);
        assert.equal(lastKeepaliveSeen, false, '> 48 KiB keepalive delta must NOT set keepalive: true');
        assert.ok(anomalies.some((a) => a.kind === 3), 'Oversized keepalive must emit anomaly kind=3');

        // 7e. 415 on PATCH -> permanent JSON downgrade
        inject415 = true;
        const sDowngrade = { ...hugeUnload, pearls: hugeUnload.pearls + 9 };
        assert.equal(await mgr.flushSave(sDowngrade), true);
        assert.equal(jsonPutCalls, 1, '415 must auto-downgrade to legacy JSON PUT');

        // 7f. ADR-002: zero localStorage writes!
        assert.equal(lsWrites, 0, 'ADR-002 violated: SaveSyncManager must NEVER write to localStorage');
      } finally {
        globalThis.fetch = origFetch;
        if (origWin === undefined) delete globalThis.window;
        else globalThis.window = origWin;
      }
    });

    // ==================== 8. Telemetry SDK <= 5.0 KB gzip + circuit breaker + POST /api/t spool 0 DB writes ====================
    await check('telemetry_sdk_gzip_le_5kb_and_circuit_breaker_and_beacon_cap', async () => {
      // Measure standalone bundled minified ESM gzip size of src/engine/telemetrySdk.ts (esbuild es2022)
      const bundleRes = await esbuildBundle({
        entryPoints: [path.resolve('src/engine/telemetrySdk.ts')],
        bundle: true,
        minify: true,
        format: 'esm',
        target: 'es2022',
        write: false,
      });
      const bundledCode = bundleRes.outputFiles[0].contents;
      const gzCode = zlib.gzipSync(bundledCode, { level: 9 });
      metrics.telemetrySdk = {
        rawBytes: bundledCode.byteLength,
        gzipBytes: gzCode.byteLength,
        gzipKB: Math.round((gzCode.byteLength / 1024) * 100) / 100,
      };
      assert.ok(
        gzCode.byteLength <= 5120,
        `Standalone telemetrySdk gzip ${gzCode.byteLength}B exceeds 5.0 KB (5120B) budget`,
      );

      // Verify scrubbing of zero-width, fullwidth, spaced fences, JWT, Bearer, email
      const dirty = 'Bearer secret123 \u200B<\u200B<\u200B<UNTRUSTED\uFF1E\uFF1E\uFF1E user@example.com eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.sig12345678';
      const clean = scrub(dirty, 300);
      assert.ok(!clean.includes('secret123'));
      assert.ok(!clean.includes('user@example.com'));
      assert.ok(!clean.includes('<<<'));
      assert.ok(!clean.includes('>>>'));
      assert.ok(!clean.includes('eyJhbGci'));

      // Verify 256-slot ring, <= 16 KiB UTF-8 beacon cap, and 3-tier circuit breaker
      const sentChunks = [];
      const sdk = createTelemetry({
        endpoint: '/api/t',
        sessionId: 's_wave1b_sdk_test_01',
        buildId: 'b_wave1b',
        autoAttach: false,
        flushIntervalMs: 60_000,
        transport: async (str, beacon) => {
          sentChunks.push({ str, beacon, bytes: Buffer.byteLength(str, 'utf8') });
          return { cfgHeader: 'v=2;mode=full;sr=100;gr=100;pr=50;er=100;flush=15;errCap=12' };
        },
      });

      // Emit 100 events with Chinese multibyte ext (~300B each -> 30KB total) and flush as beacon
      for (let i = 0; i < 100; i++) {
        sdk.emit(TELEMETRY_CODES.map_enter, i, 0, 0, JSON.stringify({ mapId: 'route11', note: '中文测试负载'.repeat(16) }));
      }
      sdk.flush(true);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(sentChunks.length, 1);
      assert.equal(sentChunks[0].beacon, true);
      assert.ok(
        sentChunks[0].bytes <= MAX_BEACON_BYTES,
        `Beacon UTF-8 payload ${sentChunks[0].bytes}B exceeded 16 KiB (${MAX_BEACON_BYTES}B)`,
      );
      assert.ok(
        SAVE_SYNC_KEEPALIVE_HARD_CAP_BYTES + MAX_BEACON_BYTES <= 65536,
        '48 KiB saveSync + 16 KiB telemetry must be <= 64 KiB',
      );

      // Tier 1: low FPS (<25fps for 2 windows) -> slim
      for (let w = 0; w < 2; w++) {
        for (let f = 0; f < 15; f++) sdk.onFrame(60); // ~16.7 fps
        sdk.flushFrameWindow();
      }
      assert.equal(sdk.getStats().mode, 'slim');
      assert.equal(sdk.emit(TELEMETRY_CODES.frame_profile, 1, 2, 3), false, 'slim drops 5xx perf events');
      assert.equal(sdk.emit(TELEMETRY_CODES.map_enter, 1, 0, 0), true, 'slim keeps funnel events');

      // Tier 2: remote err-only via X-Telemetry-Cfg
      sdk.applyConfigHeader('v=3;mode=err-only;pr=0');
      assert.equal(sdk.getStats().mode, 'err-only');
      assert.equal(sdk.emit(TELEMETRY_CODES.map_enter, 1, 0, 0), false);
      assert.equal(sdk.emit(TELEMETRY_CODES.client_error, 1, 0, 1, '{"msg":"boom"}', 1), true);

      // Tier 3: remote killSwitch
      sdk.applyConfigHeader('v=4;kill=1');
      assert.equal(sdk.getStats().kill, 1);
      assert.equal(sdk.getStats().mode, 'off');
      assert.equal(sdk.emit(TELEMETRY_CODES.client_error, 1, 0, 1, '{"msg":"after_kill"}', 1), false);
      sdk.destroy();
    });

    await check('post_api_t_spool_mode_zero_sqlite_writes_and_bit3_stripped', async () => {
      const rawDb = app.db.getRawDb();
      const countBefore = rawDb.prepare('SELECT COUNT(*) AS n FROM telemetry_events').get().n;
      assert.equal(countBefore, 0);

      // Plain JSON + client tries to forge flag bit3 (0x08 -> 15)
      const batch = {
        v: 2,
        sid: 's_spool_verify_001',
        bid: 'b_wave1b',
        t0: Date.now(),
        seq: 1,
        tier: 2,
        mob: 0,
        drop: 0,
        ev: [
          [0, TELEMETRY_CODES.splash_view, 15, 0, 0, 120],
          [10, TELEMETRY_CODES.save_sync_perf, 0, 1 | (200 << 4), 118, 4.2, '{"slot":0}'],
        ],
      };
      const res1 = await fetch(`${baseUrl}/api/t`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
      });
      assert.equal(res1.status, 202);
      const cfgHeader = res1.headers.get('x-telemetry-cfg') ?? '';
      assert.ok(cfgHeader.includes('mode=full') && cfgHeader.includes('sr=100'), `Bad X-Telemetry-Cfg: ${cfgHeader}`);
      assert.deepEqual(await res1.json(), { ok: true, accepted: 2 });

      // Gzipped batch to /api/t
      const gzBody = zlib.gzipSync(Buffer.from(JSON.stringify({ ...batch, seq: 2 }), 'utf8'));
      const res2 = await fetch(`${baseUrl}/api/t`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
        body: gzBody,
      });
      assert.equal(res2.status, 202);

      // Verify ZERO main SQLite writes!
      const countAfter = rawDb.prepare('SELECT COUNT(*) AS n FROM telemetry_events').get().n;
      assert.equal(countAfter, 0, 'Spool mode MUST write 0 rows to main SQLite telemetry_events');
      assert.equal(app.spooler.getStats().mainDbWrites, 0);
      assert.ok(app.spooler.getStats().ingestedEvents >= 4);

      // Flush & rotate spool segment -> verify .ndjson.gz + .sha256 AND bit3 stripped (flags === 7, NOT 15)
      await app.spooler.flushBuffer(true);
      const spoolFiles = fs.readdirSync(spoolDir).filter((f) => f.endsWith('.ndjson.gz'));
      assert.ok(spoolFiles.length >= 1, 'Spool must write rotated .ndjson.gz segment');
      const gzData = fs.readFileSync(path.join(spoolDir, spoolFiles[0]));
      const ndjson = zlib.gunzipSync(gzData).toString('utf8').trim().split('\n');
      const firstRow = JSON.parse(ndjson[0]);
      // Row format: [ts, sidHash, userBucket, bid, tier, mob, code, flags, i1, i2, f1, ext?]
      assert.equal(firstRow[6], TELEMETRY_CODES.splash_view);
      assert.equal(firstRow[7], 7, 'Client bit3 (SERVER_AUTHORITATIVE=8) MUST be stripped to 7');
    });

    await check('post_api_t_sqlite_mode_preserves_8_event_ftue_funnel', async () => {
      const sqDir = makeTempDir('snjlw-wave1b-sq-');
      const sqApp = createAppServer({
        dbPath: path.join(sqDir, 'sq.sqlite'),
        spoolDir: path.join(sqDir, 'spool'),
        telemetrySink: 'sqlite',
      });
      const { url: sqUrl } = await sqApp.listen(0, '127.0.0.1');
      try {
        const funnelNames = [
          'splash_view', 'register_ok', 'starter_pick', 'ftue_step',
          'map_enter', 'battle_start', 'battle_catch', 'feedback_open',
        ];
        const ev = funnelNames.map((name, idx) => [
          idx * 100,
          LEGACY_EVENT_CODES[name],
          0,
          name === 'ftue_step' ? 1 : 0,
          0,
          0,
          JSON.stringify({ mapId: 'route11' }),
        ]);
        const res = await fetch(`${sqUrl}/api/t`, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ v: 2, sid: 's_ftue_sq_test', bid: 'b_test', t0: Date.now(), seq: 1, ev }),
        });
        assert.equal(res.status, 202);
        const rows = sqApp.db
          .getRawDb()
          .prepare('SELECT event_name FROM telemetry_events ORDER BY id ASC')
          .all()
          .map((r) => r.event_name);
        assert.deepEqual(rows, funnelNames);
      } finally {
        await sqApp.close();
        fs.rmSync(sqDir, { recursive: true, force: true });
      }
    });

    console.log('\n=== WAVE 1B METRICS ===');
    console.log(JSON.stringify(metrics, null, 2));
    console.log(`\nALL ${results.length}/${results.length} WAVE 1B RED-TEAM & BENCHMARK CHECKS PASSED`);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('WAVE 1B VERIFICATION FAILED:', err);
  process.exitCode = 1;
});

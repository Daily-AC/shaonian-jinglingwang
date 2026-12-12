import assert from 'node:assert/strict';
import http from 'node:http';
import { createAppServer } from './app.ts';
import { ALL_SPECIES } from '../src/data/sprites.ts';
import type { SaveSlot, SpriteInstance } from '../src/data/types.ts';
import { createSpriteInstance } from '../src/engine/core.ts';

async function httpJson(
  baseUrl: string,
  method: string,
  reqPath: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: Record<string, unknown>; raw: string }> {
  const url = new URL(reqPath, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      { method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let body: Record<string, unknown> = {};
          try {
            body = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            // keep empty
          }
          resolve({ status: res.statusCode ?? 0, body, raw });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function main(): Promise<void> {
  const prevFeedbackTok = process.env.SNJLW_FEEDBACK_BOT_TOKEN;
  const prevDiagTok = process.env.SNJLW_DIAG_BOT_TOKEN;
  const prevAdminTok = process.env.SNJLW_ADMIN_TOKEN;
  delete process.env.SNJLW_FEEDBACK_BOT_TOKEN;
  delete process.env.SNJLW_DIAG_BOT_TOKEN;
  delete process.env.SNJLW_ADMIN_TOKEN;

  const app = createAppServer({
    dbPath: ':memory:',
    assetArchiveDir: null,
    botDiagRateLimitMax: 20,
    botDiagRateLimitWindowMs: 60_000,
  });

  try {
    const { url: baseUrl } = await app.listen(0, '127.0.0.1');

    // 1. Fail-closed 403 when no token configured
    const unauth1 = await httpJson(baseUrl, 'GET', '/api/bot/diag/game');
    assert.equal(unauth1.status, 403, 'must fail-closed 403 when env tokens unset');

    // Configure SNJLW_FEEDBACK_BOT_TOKEN
    const botTok = 'test-bot-secret-token-999';
    process.env.SNJLW_FEEDBACK_BOT_TOKEN = botTok;
    const authHeaders = { authorization: `Bearer ${botTok}` };

    // 2. Wrong token -> 403, non-GET -> 405
    const wrongTok = await httpJson(baseUrl, 'GET', '/api/bot/diag/game', {
      authorization: 'Bearer wrong-token',
    });
    assert.equal(wrongTok.status, 403);

    const postBlocked = await httpJson(baseUrl, 'POST', '/api/bot/diag/game', authHeaders);
    assert.equal(postBlocked.status, 405, 'diag routes must reject non-GET writes');

    // 3. Seed a realistic player matching #68 scenario (166 caught, 162 shiny, 1 non-shiny kawadi, 3 released)
    const secretUsername = 'realname_19900101_pii';
    const created = app.db.createUser({
      username: secretUsername,
      password: 'SecretPassword123!',
    });
    if (!created.ok) throw new Error(created.message);
    const user = created.user;
    const nowIso = new Date().toISOString();
    const party: SpriteInstance[] = [];
    const storage: SpriteInstance[] = [];

    const releasedIds = new Set(['yadi', 'yaqi', 'yagusi']);
    for (const sp of ALL_SPECIES) {
      if (releasedIds.has(sp.id)) continue;
      if (sp.id === 'kawadi') {
        const inst = createSpriteInstance('kawadi', 25, {
          ivs: { hp: 21, atk: 21, def: 21, spatk: 21, spdef: 21, spd: 21 },
          isShiny: false,
          caughtMap: '精灵庄园 · 召唤阵',
        });
        inst.crownGrade = 4;
        inst.isShiny = false;
        storage.push(inst);
      } else {
        const inst = createSpriteInstance(sp.id, 30, {
          ivs: { hp: 28, atk: 28, def: 28, spatk: 28, spdef: 28, spd: 28 },
          isShiny: true,
        });
        inst.crownGrade = 5;
        inst.isShiny = true;
        if (party.length < 3) party.push(inst);
        else storage.push(inst);
      }
    }

    const save: SaveSlot = {
      version: 3,
      slotIndex: 0,
      quwanId: user.quwanId,
      playerName: '测试训练师',
      gender: 'F',
      serverName: '趣丸1区',
      createdAt: nowIso,
      updatedAt: nowIso,
      playSeconds: 3600,
      mapId: 'manor',
      pos: { x: 480, y: 360 },
      stamina: 100,
      maxStamina: 100,
      pearls: 10000,
      stamps: 10,
      honor: 100,
      reputation: 100,
      party,
      storage,
      followUid: party[0]?.uid ?? '',
      starterId: 'huoxintu',
      seenSpecies: ALL_SPECIES.map((s) => s.id),
      caughtSpecies: ALL_SPECIES.map((s) => s.id),
      items: {},
      charmInventory: [],
      ownedCostumes: ['default'],
      equippedCostumeId: 'default',
      badges: [],
      questIndex: 5,
      completedQuests: [],
      flags: { claimedShinyBonusCount: 165, tutorialStep: 6 },
      foundEasterEggs: [],
      eggs: [],
      daily: { dateKey: '2026-12-12', signedIn: false, thermometerClaimed: false, constellationStars: 0, illusionLeft: 3, ivAttemptsLeft: 3, natureAttemptsLeft: 3, guaranteedCatchesLeft: 1, quizAnsweredIds: [] },
      stats: { battlesWon: 10, wildCaught: 200, bossesDefeated: [], towerBestFloor: 0, tianjiCleared: 0, kingWarTitles: 0, hotSpringTicks: 0, evWheelSpins: 0, megaEvolutions: 0 },
    };

    const upsertRes = app.db.upsertSaveSlot(user.id, 0, save, 0);
    assert.equal(upsertRes.ok, true);

    // Seed feedback + telemetry (including client_error with sensitive query string)
    app.db.insertFeedback({
      userId: user.id,
      quwanId: user.quwanId,
      nickname: '测试玩家',
      category: 'bug',
      message: 'PRIVATE_FEEDBACK_BODY_SHOULD_NOT_LEAK',
      mapId: 'manor',
      tutorialStep: 6,
      viewport: '960x560',
      userAgent: 'SECRET_UA_SHOULD_NOT_LEAK',
      recentErrors: [],
      attachments: [],
    });

    app.db.insertTelemetryBatch({
      sessionId: 'sess_secret_xyz_12345',
      userId: user.id,
      quwanId: user.quwanId,
      events: [
        {
          eventName: 'login_ok',
          mapId: 'manor',
          tutorialStep: 6,
          metaJson: null,
        },
        {
          eventName: 'client_error',
          mapId: 'manor',
          tutorialStep: 6,
          metaJson: JSON.stringify({
            kind: 'error',
            message: 'Failed fetch https://snjlw.z10.dev/api/test?token=SECRET_TOKEN_XYZ Bearer=ABC',
          }),
        },
      ],
    });

    // 4. Test GET /api/bot/diag/player/:quwanId
    const playerRes = await httpJson(baseUrl, 'GET', `/api/bot/diag/player/${user.quwanId}`, authHeaders);
    assert.equal(playerRes.status, 200);
    assert.equal(playerRes.body.ok, true);
    // Zero PII checks
    assert.equal(playerRes.raw.includes(secretUsername), false, 'MUST NEVER leak username or displayName');
    assert.equal(playerRes.raw.includes('SecretPassword123'), false, 'MUST NEVER leak password');
    assert.equal(playerRes.raw.includes('PRIVATE_FEEDBACK_BODY'), false, 'MUST NEVER leak raw feedback message');
    assert.equal(playerRes.raw.includes('SECRET_UA'), false, 'MUST NEVER leak userAgent');

    const dex = playerRes.body.dex as Record<string, unknown>;
    assert.equal(dex.totalSpecies, ALL_SPECIES.length);
    assert.equal(dex.caughtCount, ALL_SPECIES.length);
    assert.equal(dex.ownedShinyCount, ALL_SPECIES.length - 4);
    assert.equal(dex.claimedShinyBonusCount, 165);
    const ownedNonShiny = dex.missingShinyOwnedNonShiny as Array<Record<string, unknown>>;
    assert.equal(ownedNonShiny.length, 1);
    assert.equal(ownedNonShiny[0]?.id, 'kawadi');
    assert.equal(ownedNonShiny[0]?.crownGrade, 4);
    const notOwned = dex.missingShinyNotOwned as Array<Record<string, unknown>>;
    assert.equal(notOwned.length, 3);
    assert.deepEqual(
      notOwned.map((x) => x.id),
      ['yadi', 'yaqi', 'yagusi'],
    );
    assert.equal(notOwned.every((x) => x.caughtInDex === true), true);

    // 5. Test GET /api/bot/diag/player/:quwanId/pets
    const petsRes = await httpJson(
      baseUrl,
      'GET',
      `/api/bot/diag/player/${user.quwanId}/pets?q=${encodeURIComponent('卡瓦迪')}`,
      authHeaders,
    );
    assert.equal(petsRes.status, 200);
    assert.equal(petsRes.body.totalMatched, 1);
    const pets = petsRes.body.pets as Array<Record<string, unknown>>;
    assert.equal(pets[0]?.speciesId, 'kawadi');
    assert.equal(pets[0]?.crownGrade, 4);
    assert.equal(pets[0]?.effectiveShiny, false);

    const nonShinyRes = await httpJson(
      baseUrl,
      'GET',
      `/api/bot/diag/player/${user.quwanId}/pets?nonShiny=1`,
      authHeaders,
    );
    assert.equal(nonShinyRes.status, 200);
    assert.equal(nonShinyRes.body.totalMatched, 1);

    // 6. Test GET /api/bot/diag/player/:quwanId/events
    const evRes = await httpJson(
      baseUrl,
      'GET',
      `/api/bot/diag/player/${user.quwanId}/events?hours=24`,
      authHeaders,
    );
    assert.equal(evRes.status, 200);
    assert.equal(evRes.body.totalEvents, 2);
    assert.equal(evRes.body.distinctSessions, 1);
    assert.equal(evRes.raw.includes('sess_secret_xyz'), false, 'MUST NEVER leak raw session_id');
    assert.equal(evRes.raw.includes('SECRET_TOKEN_XYZ'), false, 'MUST redact query strings in client_error');

    // 7. Test GET /api/bot/diag/game (including 真·亚迪 which lives in spritesV3Imported.ts!)
    const gameRes = await httpJson(
      baseUrl,
      'GET',
      `/api/bot/diag/game?q=${encodeURIComponent('真·亚迪')}`,
      authHeaders,
    );
    assert.equal(gameRes.status, 200);
    const species = gameRes.body.species as Array<Record<string, unknown>>;
    assert.equal(species.length >= 1, true);
    assert.equal(species[0]?.id, 'zhenyadi');
    assert.equal(species[0]?.dexId, 315);

    // 8. Validation edge cases
    assert.equal((await httpJson(baseUrl, 'GET', '/api/bot/diag/player/1234', authHeaders)).status, 400);
    assert.equal((await httpJson(baseUrl, 'GET', '/api/bot/diag/player/99999999', authHeaders)).status, 404);
    assert.equal((await httpJson(baseUrl, 'GET', `/api/bot/diag/player/${user.quwanId}?slot=9`, authHeaders)).status, 400);

    console.log('PASS: all /api/bot/diag/* read-only, zero-PII, and accuracy checks passed');
  } finally {
    await app.close();
    if (prevFeedbackTok === undefined) delete process.env.SNJLW_FEEDBACK_BOT_TOKEN;
    else process.env.SNJLW_FEEDBACK_BOT_TOKEN = prevFeedbackTok;
    if (prevDiagTok === undefined) delete process.env.SNJLW_DIAG_BOT_TOKEN;
    else process.env.SNJLW_DIAG_BOT_TOKEN = prevDiagTok;
    if (prevAdminTok === undefined) delete process.env.SNJLW_ADMIN_TOKEN;
    else process.env.SNJLW_ADMIN_TOKEN = prevAdminTok;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

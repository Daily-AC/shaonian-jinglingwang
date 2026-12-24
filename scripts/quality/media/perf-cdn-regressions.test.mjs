import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { AudioEngine } from '../../../src/engine/audio.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import { isTelemetryEventName } from '../../../shared/protocol.ts';
import { scheduleClientPerfSample, trackPerfSample } from '../../../src/features/ops/trackers.ts';
import { AppDatabase } from '../../../server/db.ts';
import { CONFIG, browser, flush, readyAfterEvents, router } from './browser.mjs';
import { settle, silentMedia } from '../engine/silent-media.mjs';

test('audio engine caches each BGM MP3 once via HTTP 200 Blob URL and eliminates HTTP 206 refetch storms across repeated battles', async (t) => {
  const { elements, tick } = silentMedia(t);
  const fetchedUrls = [];
  let blobSeq = 0;
  const origFetch = globalThis.fetch;
  const origCreateObjectURL = URL.createObjectURL;

  globalThis.window.location = new URL('https://snjlw.z10.dev/');
  globalThis.fetch = async (url, init) => {
    fetchedUrls.push({ url: String(url), method: init?.method });
    if (String(url).includes('captive')) {
      return new Response('<html>login</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    });
  };
  URL.createObjectURL = () => `blob:https://snjlw.z10.dev/bgm-${++blobSeq}`;

  t.after(() => {
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectURL;
  });

  const engine = new AudioEngine();
  engine.prewarmBgmTracks(['battle', 'town']);
  await settle();
  await settle();

  // Only 2 HTTP 200 fetches total (1 battle + 1 overworld), zero raw Range streaming prewarm elements
  assert.equal(fetchedUrls.length, 2);
  assert.ok(fetchedUrls.every((f) => f.method === 'GET'));

  // Cycle town -> battle -> town -> battle -> town -> battle (6 scene switches!)
  for (let round = 0; round < 3; round++) {
    engine.playBgm('town', 0.1);
    await settle();
    tick(120);
    engine.playBgm('battle', 0.1);
    await settle();
    tick(120);
  }
  await settle();

  // Still ONLY 2 network fetches total! Every battle/town switch played from local blob: RAM!
  assert.equal(fetchedUrls.length, 2);
  assert.ok(elements.length >= 6);
  assert.ok(
    elements.every((el) => el.src === '' || el.src.startsWith('blob:https://snjlw.z10.dev/bgm-')),
    'Every playback element after Blob warmup must use a local blob: URL (0 Range 206 requests)',
  );

  engine.stopBgm(0);
});

test('public/sw.js caches /assets/v2/ static media while keeping API, WS, video, probes, and code uncached', () => {
  const swSrc = fs.readFileSync(new URL('../../../public/sw.js', import.meta.url), 'utf8');
  const m = swSrc.match(/const\s+MEDIA_PATH_RE\s*=\s*(\/[^;]+\/[a-z]*);/);
  assert.ok(m, 'Expected MEDIA_PATH_RE in public/sw.js');
  const re = new RegExp(m[1].slice(1, m[1].lastIndexOf('/')), m[1].slice(m[1].lastIndexOf('/') + 1));

  for (const good of [
    '/assets/v2/battle/hud_wing_player.webp',
    '/assets/v2/overworld/dock_party.webp',
    '/assets/maps/map_home_ghibli.jpg',
    '/assets/audio/bgm_battle.mp3',
  ]) {
    assert.equal(re.test(good), true, `SW should cache ${good}`);
  }
  for (const skip of ['/api/save/0', '/ws', '/assets/video/mega_evo.mp4', '/assets/index-abc.js']) {
    assert.equal(re.test(skip), false, `SW must NOT match ${skip}`);
  }
});

test('assetUrl production handicap prevents warm same-origin HTTP/2 from hijacking cold-TLS CDN, and +full routes new festival/harbor art through CDN', async (t) => {
  const QINIU = 'https://cdn.example.invalid/snjlw/assets/v0.5.0';
  const r = await router({
    VITE_ASSET_MIRRORS: `qiniu|国内高速|${QINIU}|webp+range+full`,
    VITE_ASSET_VERSION: 'v0.5.0',
    VITE_ASSET_LOCAL_WEBP: '1',
    VITE_ASSET_ORIGIN_HANDICAP_MS: '1200',
  });
  const b = browser(t);
  const wait = r.initAssetRouter({ timeoutMs: 650 });

  // WebP check + Qiniu probe start immediately; origin waits 120ms
  b.requests[0].succeed(); // lossless webp data URI
  b.advance(120);
  assert.equal(b.requests.length, 3); // [webp, qiniu, origin]

  // Origin answers fast on warm HTTP/2 connection (85ms) while Qiniu cold TLS is still in flight
  b.advance(85);
  b.requests[2].succeed();
  await flush();
  // MUST NOT prematurely lock in origin while external CDN probe is still pending!
  assert.equal(r.getAssetRouterSnapshot().initialized, false);

  // Qiniu finishes cold DNS+TLS at 340ms total -> immediately wins (340 < 85 + 1200)
  b.advance(135);
  b.requests[1].succeed();
  const state = await readyAfterEvents(r, wait);
  assert.equal(state.activeMirrorId, 'qiniu');
  assert.deepEqual(state.rankedOrder, ['qiniu', 'origin']);

  // With +full flag, shanbei and all windmill/festival images route through Qiniu first with origin fallback
  for (const path of [
    './assets/maps/map_shanbei.jpg',
    './assets/maps/battle_route11_windmill.75d54a7f.jpg',
    './assets/ui/festival-poster.webp',
    './assets/maps/festival-night.webp',
    './assets/sprites/festival-cloud.webp',
  ]) {
    const cands = r.getAssetCandidates(path);
    assert.equal(cands[0], `${QINIU}/${path.slice('./assets/'.length)}`, `Expected CDN primary for ${path}`);
    assert.equal(cands.at(-1), `${path}?v=v0.5.0`, `Expected origin fallback for ${path}`);
  }
});

test('assetUrl unblocks immediately to origin when every external mirror probe fails', async (t) => {
  const r = await router({
    ...CONFIG,
    VITE_ASSET_ORIGIN_HANDICAP_MS: '1200',
  });
  const b = browser(t);
  const wait = r.initAssetRouter({ timeoutMs: 650 });

  b.advance(120);
  b.advance(20);
  b.requests[2].succeed(); // origin responds at 140ms
  await flush();
  assert.equal(r.getAssetRouterSnapshot().initialized, false);

  b.advance(15);
  b.requests[0].fail(); // edge fails
  b.requests[1].fail(); // backup fails -> all external mirrors settled!
  const state = await readyAfterEvents(r, wait);
  assert.equal(state.activeMirrorId, 'origin');
});

test('compressed v0.4.10-v0.5.0 scene and festival media stay under strict 300KB file-size budget', () => {
  const files = [
    'public/assets/maps/map_shanbei.jpg',
    'public/assets/maps/battle_route11_windmill.75d54a7f.jpg',
    'public/assets/maps/festival-garden.webp',
    'public/assets/maps/festival-night.webp',
    'public/assets/maps/festival-summit.webp',
    'public/assets/ui/festival-poster.webp',
    'public/assets/ui/festival-lettering.webp',
    'public/assets/sprites/festival-cloud.webp',
    'public/assets/sprites/festival-lanterns.webp',
  ];
  for (const rel of files) {
    const bytes = fs.statSync(new URL(`../../../${rel}`, import.meta.url)).size;
    assert.ok(bytes <= 300 * 1024, `${rel} is ${(bytes / 1024).toFixed(1)}KB, exceeds 300KB budget`);
  }
});

test('AppDatabase leaderboard and friends metrics cache avoids re-parsing unchanged saves and invalidates immediately on save updates', () => {
  let clock = 1_750_000_000_000;
  const db = new AppDatabase(':memory:', () => clock);

  const u1 = db.createUser({ username: 'lb_user_1', password: 'pass123456' });
  const u2 = db.createUser({ username: 'lb_user_2', password: 'pass123456' });
  assert.equal(u1.ok, true);
  assert.equal(u2.ok, true);

  const s1 = createFreshSave(0, '训练师甲', 'M', '0001 源深镇', 'huobaotu');
  s1.badges = ['badge_1', 'badge_2'];
  s1.caughtSpecies = ['huobaotu', 'bobo', 'youyalu'];
  const s2 = createFreshSave(0, '训练师乙', 'F', '0001 源深镇', 'youyalu');
  s2.badges = ['badge_1'];
  s2.caughtSpecies = ['youyalu'];

  db.upsertSaveSlot(u1.user.id, 0, s1, undefined, 'create');
  db.upsertSaveSlot(u2.user.id, 0, s2, undefined, 'create');
  db.requestFriend(u1.user.id, u2.user.quwanId);
  db.respondFriendRequest(u2.user.id, u1.user.quwanId, true);

  // First call reads directly from materialized leaderboard_scores (0 JSON.parse calls!)
  const origParse = JSON.parse;
  const rawDb = db.getRawDb();
  const origPrepare = rawDb.prepare.bind(rawDb);
  let parseCount = 0;
  let parsedInputs = [];
  let preparedSqls = [];
  JSON.parse = (...args) => {
    parseCount += 1;
    parsedInputs.push(String(args[0] ?? ''));
    return origParse(...args);
  };
  rawDb.prepare = (sql) => {
    preparedSqls.push(String(sql));
    return origPrepare(sql);
  };
  try {
    const power1 = db.getGlobalLeaderboardSnapshot('power');
    assert.equal(power1.rows.length, 2);
    assert.equal(parseCount, 0, 'Materialized leaderboard_scores requires 0 JSON.parse calls');

    // Switching across pokedex, tower, honor requires ZERO JSON.parse calls!
    parseCount = 0;
    const pokedex = db.getGlobalLeaderboardSnapshot('pokedex');
    const tower = db.getGlobalLeaderboardSnapshot('tower');
    const honor = db.getGlobalLeaderboardSnapshot('honor');
    assert.equal(parseCount, 0, 'Materialized leaderboard tabs must do 0 JSON.parse calls');

    // respondFriendRequest already warmed u2 in the shared summaryMetricsCache via getUserDisplayNickname
    parsedInputs = [];
    preparedSqls = [];
    const friends = db.listFriends(u1.user.id, () => ({ online: false, mapId: null, serverName: null }));
    assert.equal(parseCount, 0, 'Shared summaryMetricsCache warmed by respondFriendRequest serves listFriends with 0 JSON.parse calls');
    assert.equal(preparedSqls.filter((s) => s.includes('payload_json')).length, 0, 'listFriends must never read payload_json');
    parseCount = 0;
    const friendsCached = db.listFriends(u1.user.id, () => ({ online: false, mapId: null, serverName: null }));
    assert.equal(parseCount, 0, 'Cached friends list must do 0 JSON.parse calls');
    assert.equal(friendsCached.friends.length, 1);
    assert.equal(pokedex.rows[0].userId, u1.user.id);
    assert.equal(pokedex.rows[0].entry.caughtCount, 3);
    assert.equal(tower.rows.length, 2);
    assert.equal(honor.rows.length, 2);
    assert.equal(friends.friends.length, 1);
    assert.equal(friends.friends[0].nickname, '训练师乙');

    // Updating u2's save updates materialized leaderboard_scores and summary_json on write
    clock += 5_000;
    s2.caughtSpecies = ['youyalu', 'bobo', 'huobaotu', 'qiaoba', 'yaqi'];
    s2.badges = ['badge_1', 'badge_2', 'badge_3'];
    s2.playerName = '冠军乙';
    db.upsertSaveSlot(u2.user.id, 0, s2, 1, 'put');

    parseCount = 0;
    const pokedex2 = db.getGlobalLeaderboardSnapshot('pokedex');
    assert.equal(parseCount, 0, 'Materialized leaderboard_scores serves updated ranking with 0 JSON.parse calls');
    assert.equal(pokedex2.rows[0].userId, u2.user.id);
    assert.equal(pokedex2.rows[0].entry.caughtCount, 5);
    assert.equal(pokedex2.rows[0].entry.nickname, '冠军乙');

    // Cold post-write listFriends immediately invalidates cache, parses ONLY lightweight summary_json once (zero payload_json SQL), and re-caches
    parseCount = 0;
    parsedInputs = [];
    preparedSqls = [];
    const friendsAfterSave = db.listFriends(u1.user.id, () => ({ online: false, mapId: null, serverName: null }));
    assert.equal(parseCount, 1, 'Post-write friends list parses updated lightweight summary_json exactly once');
    assert.equal(preparedSqls.filter((s) => s.includes('payload_json')).length, 0, 'Post-write listFriends must never read payload_json');
    assert.ok(parsedInputs[0].includes('"schemaVersion":'), 'Post-write parse must read summary_json, not full payload_json');
    assert.equal(parsedInputs[0].includes('"inventory"'), false, 'Post-write parse must not parse full save payload_json');
    assert.equal(friendsAfterSave.friends.length, 1);
    assert.equal(friendsAfterSave.friends[0].nickname, '冠军乙');
    assert.equal(friendsAfterSave.friends[0].caughtCount, 5);
    assert.equal(friendsAfterSave.friends[0].badgeCount, 3);

    parseCount = 0;
    const friendsAfterSaveCached = db.listFriends(u1.user.id, () => ({ online: false, mapId: null, serverName: null }));
    assert.equal(parseCount, 0, 'Repeated post-write friends list hits summaryMetricsCache with 0 JSON.parse calls');
    assert.equal(friendsAfterSaveCached.friends[0].nickname, '冠军乙');
  } finally {
    rawDb.prepare = origPrepare;
    JSON.parse = origParse;
    db.close();
  }
});

test('perf_sample telemetry event is registered, sanitized, and emitted once after boot sampling', (t) => {
  assert.equal(isTelemetryEventName('perf_sample'), true);
  const sent = [];
  trackPerfSample((ev, meta) => sent.push({ ev, meta }), {
    bootMs: 412.6,
    fcpMs: 890.2,
    avgFps: 59.8,
    lowFpsPct: 3.4,
    slowAssetCount: 2,
    maxAssetMs: 3120.9,
    activeMirrorId: 'qiniu',
    mobile: false,
    tier: 'ultra',
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    ev: 'perf_sample',
    meta: {
      bootMs: 413,
      fcpMs: 890,
      avgFps: 60,
      lowFpsPct: 3,
      slowAssetCount: 2,
      maxAssetMs: 3121,
      mirrorId: 'qiniu',
      mobile: false,
      tier: 'ultra',
    },
  });

  // Verify scheduleClientPerfSample collects paint/resource/RAF timings and cancels cleanly
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevPerf = globalThis.performance;
  const rafQueue = [];
  globalThis.window = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame: () => {},
  };
  globalThis.document = { visibilityState: 'visible' };
  globalThis.performance = {
    getEntriesByType: (type) => {
      if (type === 'paint') return [{ name: 'first-contentful-paint', startTime: 640 }];
      if (type === 'resource') return [{ duration: 240 }, { duration: 2800 }, { duration: 4200 }];
      return [];
    },
  };
  t.after(() => {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.performance = prevPerf;
  });

  const emitted = [];
  scheduleClientPerfSample(
    (ev, meta) => emitted.push({ ev, meta }),
    () => ({ bootMs: 320, activeMirrorId: 'qiniu', mobile: true, tier: 'balanced' }),
    1000,
  );
  t.mock.timers.tick(1000);
  // Simulate 5 frames across 2000ms (1 slow frame > 40ms, 3 normal 16ms frames)
  let ts = 1000;
  for (const dt of [0, 16, 16, 50, 1950]) {
    ts += dt;
    const cb = rafQueue.shift();
    if (cb) cb(ts);
  }
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].ev, 'perf_sample');
  assert.equal(emitted[0].meta.fcpMs, 640);
  assert.equal(emitted[0].meta.slowAssetCount, 2);
  assert.equal(emitted[0].meta.maxAssetMs, 4200);
  assert.equal(emitted[0].meta.mirrorId, 'qiniu');
  assert.equal(emitted[0].meta.mobile, true);
});

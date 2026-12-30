import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAPS } from '../../../src/data/world.ts';
import {
  buildMirrorClearanceZones,
  filterTownMirrors,
  mirrorActorToRemotePlayer,
  stepMirrorActors,
  syncTownMirrorActors,
} from '../../../src/engine/townMirrorPatrol.ts';
import { isWalkableWildPoint, minClearanceRatio } from '../../../src/engine/wildSpawns.ts';
import { OnlineTrainerCardModal } from '../../../src/components/SocialModals.tsx';
import { SettingsModal } from '../../../src/components/QuizAndMuseumModals.tsx';
import { PvpBattleView } from '../../../src/features/pvp/PvpBattleView.tsx';
import { act, one } from '../dom.mjs';
import { button, choose, fresh, game, text, tick } from '../menus/kit.mjs';
import { world } from '../world/scene.mjs';
import { rig } from './bench.mjs';

function makeMirror(idx, mapId = 'shanbei') {
  return {
    mirrorId: `mirror_${30000000 + idx}`,
    quwanId: String(30000000 + idx),
    nickname: `留影客${idx}`,
    mapId,
    avatar: {
      gender: idx % 2 === 0 ? 'F' : 'M',
      costumeId: 'starter_cap',
      followerSpeciesId: 'huoxintu',
      followerShiny: idx === 1,
    },
    lastActiveAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    totalPower: 1800 + idx * 100,
    badgeCount: 3,
    seed: 1000 + idx * 97,
  };
}

test('townMirrorPatrol: filters private maps, self, live humans, hide switch, and smoothly fades out superseded mirrors', () => {
  const incoming = [1, 2, 3, 4, 5, 6, 7].map((i) => makeMirror(i, 'shanbei'));

  // Private map always empty
  assert.deepEqual(
    filterTownMirrors(
      incoming.map((m) => ({ ...m, mapId: 'home' })),
      { mapId: 'home', selfQuwanId: '99999999', liveRemoteQuwanIds: new Set() },
    ),
    [],
  );

  // Local hide toggle suppresses all mirrors
  assert.deepEqual(
    filterTownMirrors(incoming, {
      mapId: 'shanbei',
      selfQuwanId: '99999999',
      liveRemoteQuwanIds: new Set(),
      hideOfflineMirrors: true,
    }),
    [],
  );

  // Solo viewer gets capped at 3 offline mirrors (1 self + 3 mirrors = 4 target total)
  const soloFiltered = filterTownMirrors(incoming, {
    mapId: 'shanbei',
    selfQuwanId: '30000001',
    liveRemoteQuwanIds: new Set(),
  });
  assert.equal(soloFiltered.length, 3);
  assert.ok(!soloFiltered.some((m) => m.quwanId === '30000001'));

  // Excludes self and live remote players, caps total (1 self + live + mirrors <= 4)
  const withTwoLive = filterTownMirrors(incoming, {
    mapId: 'shanbei',
    selfQuwanId: '30000001',
    liveRemoteQuwanIds: new Set(['30000002', '30000003']),
  });
  // 1 self + 2 live = 3 -> 1 mirror slot remaining
  assert.equal(withTwoLive.length, 1);
  assert.ok(!withTwoLive.some((m) => m.quwanId === '30000001'));
  assert.ok(!withTwoLive.some((m) => m.quwanId === '30000002'));
  assert.ok(!withTwoLive.some((m) => m.quwanId === '30000003'));

  // 1 self + 3 live = 4 -> 0 offline mirrors
  assert.deepEqual(
    filterTownMirrors(incoming, {
      mapId: 'shanbei',
      selfQuwanId: '30000001',
      liveRemoteQuwanIds: new Set(['30000002', '30000003', '30000004']),
    }),
    [],
  );

  // Spawn & patrol 3 mirrors inside shanbei walkBounds, avoiding NPCs, portals, wilds, and crowding
  const filtered = soloFiltered;
  const map = MAPS.shanbei;
  const actors = new Map();
  syncTownMirrorActors(actors, filtered, map);
  assert.equal(actors.size, 3);

  const staticZones = buildMirrorClearanceZones(map);
  const actorList = Array.from(actors.values());
  for (const actor of actorList) {
    assert.ok(isWalkableWildPoint(actor.x, actor.y, map.walkBounds, map.hotSpringRect, 20));
    assert.ok(minClearanceRatio(actor.x, actor.y, staticZones) >= 0.65);
    const asRemote = mirrorActorToRemotePlayer(actor);
    assert.equal(asRemote.isOfflineMirror, true);
    assert.equal(asRemote.quwanId, actor.mirror.quwanId);
  }
  // All 3 mirrors spread cleanly across the plaza without bunching
  for (let i = 0; i < actorList.length; i += 1) {
    for (let j = i + 1; j < actorList.length; j += 1) {
      const dist = Math.hypot(actorList[i].x - actorList[j].x, actorList[i].y - actorList[j].y);
      assert.ok(dist >= 115, `expected generous spacing between mirrors, got ${Math.round(dist)}px`);
    }
  }

  // Step forward 14 seconds -> mirrors finish initial pause, start strolling, stay in bounds
  const straightPath = (_sx, _sy, gx, gy) => [{ x: gx, y: gy }];
  const startPositions = new Map(
    Array.from(actors.entries()).map(([id, a]) => [id, { x: a.x, y: a.y }]),
  );
  for (let i = 0; i < 140; i++) {
    stepMirrorActors(actors, 0.1, map, straightPath, i * 0.1);
  }
  let anyMoved = false;
  for (const [id, actor] of actors.entries()) {
    assert.ok(isWalkableWildPoint(actor.x, actor.y, map.walkBounds, map.hotSpringRect, 20));
    const prev = startPositions.get(id);
    if (Math.hypot(actor.x - prev.x, actor.y - prev.y) > 8) anyMoved = true;
  }
  assert.ok(anyMoved, 'expected at least one mirror to begin patrolling after pause window');

  // When a live human arrives for the first mirror, it smoothly fades out and is removed
  const firstId = filtered[0].mirrorId;
  const remaining = filtered.slice(1);
  syncTownMirrorActors(actors, remaining, map);
  assert.equal(actors.get(firstId)?.fadingOut, true);
  for (let i = 0; i < 8; i++) {
    stepMirrorActors(actors, 0.1, map, straightPath, 15 + i * 0.1);
  }
  assert.equal(actors.has(firstId), false, 'superseded mirror should fade out and disappear');
  assert.equal(actors.size, 2);
});

test('OnlineTrainerCardModal shows honest 离线留影 meta, rule chooser for 与留影切磋, and self privacy toggle', async (t) => {
  const p = game(t, fresh());
  const sparCalls = [];
  const cardPayload = {
    ok: true,
    card: {
      quwanId: '30000088',
      nickname: '星夜训练师',
      gender: 'F',
      costumeId: 'starter_cap',
      starterId: 'huoxintu',
      followerSpeciesId: 'huoxintu',
      followerShiny: false,
      badgeCount: 4,
      caughtCount: 38,
      totalPower: 2680,
      highestLevel: 48,
      dreamTowerFloor: 15,
      honorLevel: 2,
      honorPoints: 180,
      serverName: '0001 源深镇',
      online: false,
      currentMapId: null,
      lastActiveAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
      allowTownMirror: true,
      friendshipStatus: 'none',
      partyPreview: [
        { speciesId: 'huoxintu', nickname: '火心兔', level: 48, crownGrade: 4, isShiny: false },
      ],
    },
  };

  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => cardPayload,
    text: async () => JSON.stringify(cardPayload),
  }));

  p.open(OnlineTrainerCardModal, {
    targetQuwanId: '30000088',
    fallbackNickname: '星夜训练师',
    isAuthenticated: true,
    onClose: p.action('close'),
    onToast: p.action('toast'),
    onVisitHome: p.action('visit'),
    onChallengeDuel: p.action('duel'),
    onSparOfflineMirror: (target) => sparCalls.push(target),
  });
  await tick();
  await tick();

  assert.match(text(), /离线留影 · 上次活跃 3 小时前/);
  assert.ok(button('与留影切磋'));
  assert.ok(button('加为好友'));
  assert.ok(button('参观小屋'));
  const portraitImg = one('.isle-portrait[data-large="true"] img:last-child');
  assert.match(
    portraitImg.getAttribute('src') ?? '',
    /\/assets\/v2\/onboarding\/trainer_girl_v2\.png/,
    'default offline mirror trainer card must display V2 original portrait',
  );

  choose('与留影切磋');
  assert.ok(button('公平 100 级同步（推荐）'));
  assert.ok(button('原等级切磋'));

  choose('公平 100 级同步（推荐）');
  assert.deepEqual(sparCalls, [{ quwanId: '30000088', nickname: '星夜训练师', rule: 'fair_100' }]);
});

test('SettingsModal exposes server-synced town mirror opt-in toggle and local hide offline mirrors toggle', async (t) => {
  const p = game(t, fresh());
  const toggled = [];
  p.open(SettingsModal, {
    muted: false,
    bgmVol: 0.5,
    sfxVol: 0.5,
    theaterMode: false,
    timerEnabled: true,
    allowTownMirror: true,
    hideOfflineMirrors: false,
    onToggleTheater: () => {},
    onToggleTimer: () => {},
    onToggleAllowTownMirror: () => toggled.push('allow'),
    onToggleHideOfflineMirrors: () => toggled.push('hide'),
    onExportSave: () => {},
    onReturnLogin: () => {},
    onClose: () => {},
  });
  await tick();

  choose('更多设置');
  choose('允许我的留影在城镇巡游（接受离线切磋）');
  choose('隐藏城镇离线留影');
  assert.deepEqual(toggled, ['allow', 'hide']);
});

test('PvpBattleView renders 【城镇留影】 badge, zero-rating note, and daily reward progress', async (t) => {
  const p = game(t, fresh());
  const snapshot = {
    roomId: 'town_mirror_room_1',
    roomCode: null,
    mode: 'ranked_fair',
    season: 'S0',
    phase: 'ended',
    turn: 3,
    weather: 'clear',
    tieToggle: false,
    turnDeadlineAt: Date.now() + 20_000,
    serverTime: Date.now(),
    yourSide: 'p1',
    p1: {
      userId: 1,
      quwanId: '10000001',
      nickname: '小明',
      rating: 1050,
      connected: true,
      submittedAction: false,
      active: {
        activeIndex: 0,
        stages: { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
        shield: null,
        statusTurns: 0,
        lastTakenDamage: 0,
        lastTakenCategory: null,
      },
      party: [
        {
          uid: 'p1_0',
          speciesId: 'huoxintu',
          level: 100,
          gender: 'M',
          isShiny: false,
          crownGrade: 5,
          hp: 260,
          maxHp: 300,
          fainted: false,
          status: 'none',
          types: ['火'],
        },
      ],
    },
    p2: {
      userId: -1,
      quwanId: '30000088',
      nickname: '【城镇留影】星夜训练师 的镜像',
      rating: 1050,
      connected: true,
      submittedAction: false,
      isBot: true,
      isTownMirror: true,
      botSourceNickname: '星夜训练师',
      botDifficulty: 'standard',
      active: {
        activeIndex: 0,
        stages: { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
        shield: null,
        statusTurns: 0,
        lastTakenDamage: 0,
        lastTakenCategory: null,
      },
      party: [
        {
          uid: 'p2_0',
          speciesId: 'youyalu',
          level: 100,
          gender: 'F',
          isShiny: false,
          crownGrade: 5,
          hp: 0,
          maxHp: 300,
          fainted: true,
          status: 'none',
          types: ['草'],
        },
      ],
    },
    yourParty: [
      {
        uid: 'p1_0',
        speciesId: 'huoxintu',
        level: 100,
        gender: 'M',
        isShiny: false,
        crownGrade: 5,
        hp: 260,
        maxHp: 300,
        fainted: false,
        status: 'none',
        types: ['火'],
        stats: { hp: 300, atk: 240, def: 180, spatk: 200, spdef: 180, spd: 260 },
        nature: '固执',
        skills: [
          { id: 'tackle', name: '撞击', type: '普', category: '物理', power: 40, pp: 35, maxPp: 35, priority: 0 },
        ],
      },
    ],
    mustSwitch: false,
    isBotMatch: true,
    isTownMirror: true,
    mirrorTargetQuwanId: '30000088',
    mirrorRule: 'fair_100',
    botSourceNickname: '星夜训练师',
    botDifficulty: 'standard',
    winnerUserId: 1,
    endReason: 'ko',
  };

  const props = {
    snapshot,
    connectionStatus: 'connected',
    battleLog: [],
    lastMatchEnd: {
      roomId: 'town_mirror_room_1',
      mode: 'ranked_fair',
      season: 'S0',
      winnerUserId: 1,
      reason: 'ko',
      turns: 3,
      durationMs: 18_000,
      ratingBefore: 1050,
      ratingAfter: 1050,
      ratingDelta: 0,
      ratingNote: 'town_mirror',
      isBotMatch: true,
      isTownMirror: true,
      mirrorTargetQuwanId: '30000088',
      mirrorRule: 'fair_100',
      botSourceNickname: '星夜训练师',
      townMirrorReward: {
        pearlsGranted: 120,
        dailyRewardedCount: 1,
        dailyRewardLimit: 3,
        targetAlreadyRewarded: false,
        dailyCapReached: false,
      },
    },
    pendingAction: null,
    opponentDisconnectedUntil: null,
    serverTimeOffsetMs: 0,
    errorMessage: null,
    onAction: () => {},
    onReconnect: () => {},
    onReturnToLobby: () => {},
  };
  const update = p.open(PvpBattleView, props);
  await tick();

  const result = one('[aria-label="对战结算"]');
  assert.equal(result.dataset.pvpSettlement, '1');
  assert.equal(result.dataset.pvpOutcome, 'victory');
  assert.equal(result.querySelector('.pvp-gh-result-tile'), null);
  assert.equal(result.querySelector('.v2-bat-pvp-result-tile'), null);
  assert.ok(result.querySelector('img[src*="sunny_settlement_board.png"]'));
  assert.ok(result.querySelector('img[src*="reward_ribbon_v2.png"]'));
  assert.ok(result.querySelector('img[src*="icon_pearl_reward.png"]'));
  assert.ok(result.querySelector('img[src*="wax_seal_badge.png"]'));
  assert.match(result.textContent, /【城镇留影】/);
  assert.match(result.textContent, /星夜训练师 的镜像 · 公平 100 级同步/);
  assert.match(result.textContent, /零排位分影响/);
  assert.match(result.textContent, /\+120 珍珠 · 今日留影奖励 1\/3/);

  const noCredit = { ...props.lastMatchEnd.townMirrorReward, pearlsGranted: 0, updatedSlot: null };
  for (const [changes, expected] of [
    [{}, '本场未发放奖励，不消耗今日次数'],
    [{ dailyCapReached: true, dailyRewardedCount: 3 }, '今日切磋奖励 3/3 已领完'],
    [{ targetAlreadyRewarded: true }, '今日已领过该训练师留影奖励（1/3）'],
  ]) {
    update({ lastMatchEnd: { ...props.lastMatchEnd, townMirrorReward: { ...noCredit, ...changes } } });
    await tick();
    assert.equal(one('[data-town-mirror-reward]').textContent.includes(expected), true);
    assert.doesNotMatch(one('[aria-label="对战结算"]').textContent, /\+120 珍珠/);
  }
});

test('PvpArenaModal forwards townMirrorReward via onTownMirrorReward even when using a standalone PvpClientController', async (t) => {
  const sockets = [];
  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.OPEN;
      this.sent = [];
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      sockets.push(this);
    }
    send(payload) {
      this.sent.push(JSON.parse(payload));
    }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
  }
  const prevWs = globalThis.WebSocket;
  globalThis.WebSocket = FakeWebSocket;
  t.after(() => {
    globalThis.WebSocket = prevWs;
  });

  const ui = rig(t);
  const rewards = [];
  ui.show({
    controller: undefined,
    autoConnectStandalone: true,
    onTownMirrorReward: (roomId, reward) => rewards.push({ roomId, reward }),
  });
  await tick();

  assert.equal(sockets.length, 1, 'standalone mode should open its own WebSocket');
  const sock = sockets[0];
  act(() => {
    sock.onopen?.();
  });

  const matchEndMsg = {
    type: 'pvp_match_end',
    roomId: 'standalone_mirror_room_42',
    mode: 'ranked_fair',
    season: 'S0',
    winnerUserId: 1,
    reason: 'ko',
    turns: 2,
    durationMs: 9000,
    ratingBefore: 1000,
    ratingAfter: 1000,
    ratingDelta: 0,
    ratingNote: 'town_mirror',
    isBotMatch: true,
    isTownMirror: true,
    mirrorTargetQuwanId: '30000088',
    mirrorRule: 'fair_100',
    botSourceNickname: '星夜训练师',
    townMirrorReward: {
      pearlsGranted: 120,
      dailyRewardedCount: 1,
      dailyRewardLimit: 3,
      targetAlreadyRewarded: false,
      dailyCapReached: false,
      updatedSlot: {
        slotIndex: 0,
        version: 9,
        pearls: 620,
        stamps: 10,
      },
    },
    snapshot: {
      roomId: 'standalone_mirror_room_42',
      roomCode: null,
      mode: 'ranked_fair',
      season: 'S0',
      phase: 'ended',
      turn: 2,
      weather: 'clear',
      tieToggle: false,
      turnDeadlineAt: Date.now() + 20_000,
      serverTime: Date.now(),
      yourSide: 'p1',
      p1: {
        userId: 1,
        quwanId: '10000001',
        nickname: '小明',
        rating: 1000,
        connected: true,
        submittedAction: false,
        active: {
          activeIndex: 0,
          stages: { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
          shield: null,
          statusTurns: 0,
          lastTakenDamage: 0,
          lastTakenCategory: null,
        },
        party: [
          {
            uid: 'p1_0',
            speciesId: 'huoxintu',
            level: 100,
            gender: 'M',
            isShiny: false,
            crownGrade: 5,
            hp: 260,
            maxHp: 300,
            fainted: false,
            status: 'none',
            types: ['火'],
          },
        ],
      },
      p2: {
        userId: -1,
        quwanId: '30000088',
        nickname: '【城镇留影】星夜训练师 的镜像',
        rating: 1000,
        connected: true,
        submittedAction: false,
        isBot: true,
        isTownMirror: true,
        botSourceNickname: '星夜训练师',
        botDifficulty: 'standard',
        active: {
          activeIndex: 0,
          stages: { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
          shield: null,
          statusTurns: 0,
          lastTakenDamage: 0,
          lastTakenCategory: null,
        },
        party: [
          {
            uid: 'p2_0',
            speciesId: 'youyalu',
            level: 100,
            gender: 'F',
            isShiny: false,
            crownGrade: 5,
            hp: 0,
            maxHp: 300,
            fainted: true,
            status: 'none',
            types: ['草'],
          },
        ],
      },
      yourParty: [
        {
          uid: 'p1_0',
          speciesId: 'huoxintu',
          level: 100,
          gender: 'M',
          isShiny: false,
          crownGrade: 5,
          hp: 260,
          maxHp: 300,
          fainted: false,
          status: 'none',
          types: ['火'],
          stats: { hp: 300, atk: 240, def: 180, spatk: 200, spdef: 180, spd: 260 },
          nature: '固执',
          skills: [
            { id: 'tackle', name: '撞击', type: '普', category: '物理', power: 40, pp: 35, maxPp: 35, priority: 0 },
          ],
        },
      ],
      mustSwitch: false,
      isBotMatch: true,
      isTownMirror: true,
      mirrorTargetQuwanId: '30000088',
      mirrorRule: 'fair_100',
      botSourceNickname: '星夜训练师',
      botDifficulty: 'standard',
      winnerUserId: 1,
      endReason: 'ko',
    },
  };

  act(() => {
    sock.onmessage?.({ data: JSON.stringify(matchEndMsg) });
  });
  await tick();

  assert.equal(rewards.length, 1);
  assert.equal(rewards[0].roomId, 'standalone_mirror_room_42');
  assert.equal(rewards[0].reward.pearlsGranted, 120);
  assert.deepEqual(rewards[0].reward.updatedSlot, {
    slotIndex: 0,
    version: 9,
    pearls: 620,
    stamps: 10,
  });
});

test('WorldStage renders offline town mirrors with V2 vertical aspect ratio, mirrored back-steps, and zero legacy/b_step2 requests', (t) => {
  const mirrorBoy = makeMirror(1, 'shanbei');
  const mirrorGirl = makeMirror(2, 'shanbei');
  const mirrorCostume = {
    ...makeMirror(3, 'shanbei'),
    avatar: { ...makeMirror(3, 'shanbei').avatar, costumeId: 'cute_duck' },
  };
  const b = world(t, {
    map: MAPS.shanbei,
    settings: {
      offlineMirrors: [mirrorBoy, mirrorGirl, mirrorCostume],
      hideOfflineMirrors: false,
    },
  });

  const walkDims = {
    './assets/v2/overworld/hero_boy_v2_f_idle.png': [172, 340],
    './assets/v2/overworld/hero_boy_v2_f_step1.png': [180, 340],
    './assets/v2/overworld/hero_boy_v2_f_step2.png': [166, 340],
    './assets/v2/overworld/hero_boy_v2_b_idle.png': [156, 340],
    './assets/v2/overworld/hero_boy_v2_b_step1.png': [173, 340],
    './assets/v2/overworld/hero_girl_v2_f_idle.png': [170, 340],
    './assets/v2/overworld/hero_girl_v2_f_step1.png': [189, 340],
    './assets/v2/overworld/hero_girl_v2_f_step2.png': [178, 340],
    './assets/v2/overworld/hero_girl_v2_b_idle.png': [159, 340],
    './assets/v2/overworld/hero_girl_v2_b_step1.png': [169, 340],
  };
  for (const [src, img] of b.requests.entries()) {
    const dims = walkDims[src];
    if (dims) {
      img.naturalWidth = dims[0];
      img.naturalHeight = dims[1];
    } else if (src.includes('costumes/') || src.includes('trainer_')) {
      img.naturalWidth = 320;
      img.naturalHeight = 320;
    }
  }

  // Advance frames so mirrors fade in and render on canvas.
  b.tick(20);

  const boyIdleCalls = b.art('./assets/v2/overworld/hero_boy_v2_f_idle.png');
  assert.ok(boyIdleCalls.length >= 1, 'male offline mirror must render with V2 boy walk frame');
  const [, , , boyW, boyH] = boyIdleCalls[0];
  assert.ok(
    Math.abs(boyW - boyH * (172 / 340)) < 1e-6,
    `male offline mirror must keep slim V2 aspect ratio, got ${boyW}x${boyH}`,
  );

  // Every V2 hero walk draw call on screen (player + offline mirrors) must preserve slim vertical aspect ratio.
  for (const [src, [natW, natH]] of Object.entries(walkDims)) {
    for (const [, , , drawW, drawH] of b.art(src)) {
      assert.ok(
        Math.abs(drawW - drawH * (natW / natH)) < 1e-6,
        `V2 walk sprite ${src} stretched: expected width ${drawH * (natW / natH)}, got ${drawW}`,
      );
    }
  }

  // Zero missing b_step2 or legacy hero walk/portrait requests.
  for (const reqPath of b.requests.keys()) {
    assert.equal(reqPath.includes('b_step2'), false, `must never request missing b_step2: ${reqPath}`);
    assert.equal(reqPath.includes('npcs/walk/hero_'), false, `must never request legacy walk frame: ${reqPath}`);
    assert.equal(reqPath.includes('npcs/hero_'), false, `must never request legacy portrait: ${reqPath}`);
  }
});

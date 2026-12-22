import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { act, all, click, key, mount, one, unmount } from '../dom.mjs';
import { choose, fresh, game, text, tick } from '../menus/kit.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { initialBattleSpeed, rememberBattleSpeed } from '../../../src/engine/battleSetup.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { validateFairBuilds } from '../../../server/pvp/roster.ts';
import { buildBattleSnapshot } from '../../../server/pvp/battleResolver.ts';
import { arena, attack, blank, turn } from '../pvp/arena.mjs';
import { setStageControl, stageControl } from './v2-mock-stage.mjs';

const ranked = 'ranked_fair';
const fair = '/api/pvp/fair-team';
const board = '/api/pvp/leaderboard';
const history = '/api/pvp/history';

const hook = registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (resolved.url === new URL('../../../src/v2/battle/battleStagePixi.ts', import.meta.url).href) {
      return { shortCircuit: true, url: new URL('./v2-mock-stage.mjs', import.meta.url).href };
    }
    return resolved;
  },
});

const { PvpArenaModal } = await import('../../../src/features/pvp/PvpArenaModal.tsx');
const { PvpClientController } = await import('../../../src/features/pvp/pvpClient.ts');
const { planPvpTurnBeats } = await import('../../../src/features/pvp/pvpTurnChoreography.ts');
hook.deregister();
const { match } = await import('./local.mjs');

function setupPvpV2(t, { save = fresh(), v2BattleEnabled = true, screenShakeEnabled = true, holdAttacks = false, holdFaints = false } = {}) {
  setStageControl({ holdAttacks, holdFaints, latest: null });
  rememberBattleSpeed(1);
  const ui = game(t, save);
  const sent = [];
  const tracks = [];
  const client = new PvpClientController({
    sender: { send: (msg) => { sent.push(structuredClone(msg)); return true; } },
  });
  bindPageAccount(1);
  client.setConnectionStatus('connected');
  t.mock.method(audio, 'getState', () => ({ track: 'town' }));
  t.mock.method(audio, 'unlock', () => {});
  t.mock.method(audio, 'playBgm', (...args) => tracks.push(args));
  t.mock.method(audio, 'stopBgm', (d) => tracks.push([null, d]));
  const oldScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = () => {};
  t.after(() => {
    unmount();
    bindPageAccount(null);
    setStageControl(null);
    rememberBattleSpeed(1);
    if (oldScroll) HTMLElement.prototype.scrollIntoView = oldScroll;
    else delete HTMLElement.prototype.scrollIntoView;
  });
  const routes = new Map([
    [fair, () => Response.json({ ok: true, builds: [], updatedAt: null })],
    [board, () => Response.json({ season: 'S0', mode: ranked, entries: [], selfRating: null })],
    [history, () => Response.json({ mode: 'all', matches: [] })],
  ]);
  ui.transport.mock.mockImplementation(async (url, options = {}) => {
    const path = url.split('?')[0];
    const respond = routes.get(path);
    if (!respond) throw new Error('No local response for ' + path);
    return await respond({ url, method: options.method ?? 'GET', headers: options.headers, body: options.body });
  });
  let fallbacks = 0;
  return {
    ...ui,
    routes,
    client,
    sent,
    tracks,
    get fallbacks() { return fallbacks; },
    get stage() { return stageControl?.latest ?? null; },
    show: (props = {}) => mount(PvpArenaModal, {
      save,
      controller: client,
      currentUserId: 1,
      v2BattleEnabled,
      screenShakeEnabled,
      onFallbackClassic: () => { fallbacks += 1; },
      onToast: (s) => ui.toasts.push(s),
      onClose: ui.action('close'),
      ...props,
    }),
    receive: (msg) => act(() => { client.handleServerMessage(msg); }),
  };
}

test('PvpArenaModal mounts the unified V2 PixiJS battle stage by default, syncs HP on exact impact frame, and defers match-end overlay until final KO finishes', async (t) => {
  const ui = setupPvpV2(t, { holdAttacks: true, holdFaints: true });
  const first = validateFairBuilds([{ speciesId: 'zhenyagusi', skillIds: ['longzhinu'], gender: 'M', nature: '固执', evs: blank }]).normalizedParty;
  const second = validateFairBuilds([{ speciesId: 'bobo', skillIds: ['zhuangji'], gender: 'M', nature: '平常', evs: blank }]).normalizedParty;

  const state = arena(first, second);
  state.p2.party[0].hp = 10; // Ensure one-hit KO on turn 1
  const beforeP1 = buildBattleSnapshot(state, 'p1', 100);
  const resolved = turn(state, attack(0), attack(0), 0.7);
  const afterP1 = buildBattleSnapshot(state, 'p1', 200);

  ui.show();
  await tick();
  ui.receive({ type: 'pvp_match_found', roomId: beforeP1.roomId, mode: 'ranked_fair', snapshot: beforeP1 });
  await tick();

  // Mounted V2 PVP stage with PixiJS controller, tech arena, dual-type non-overlapping badges, and original CrownStrip
  assert.ok(one('[data-v2-pvp-battle="1"]'));
  assert.equal(ui.stage.options.terrain, 'tech');
  assert.equal(ui.stage.options.bgImage, './assets/maps/battle_pvp_arena_ghibli.jpg');
  assert.equal(ui.stage.options.enemyMaxHpOverride, beforeP1.p2.party[0].maxHp);
  assert.equal(all('[data-v2-crown-strip]').length, 2);
  assert.equal(all('img[src*="hud_star_"]').length, 0);

  // Deliver turn resolution + match end in the same tick (as real WS server does)
  const endedSnap = { ...afterP1, phase: 'ended', winnerUserId: beforeP1.p1.userId, endReason: 'ko' };
  ui.receive({
    type: 'pvp_turn_resolved',
    roomId: beforeP1.roomId,
    turn: 1,
    order: resolved.order,
    wasSpeedTie: resolved.wasSpeedTie,
    events: resolved.events,
    snapshot: afterP1,
  });
  ui.receive({
    type: 'pvp_match_end',
    roomId: beforeP1.roomId,
    mode: 'ranked_fair',
    season: 'S0',
    winnerUserId: beforeP1.p1.userId,
    reason: 'ko',
    turns: 1,
    durationMs: 3200,
    ratingBefore: 1000,
    ratingAfter: 1016,
    ratingDelta: 16,
    snapshot: endedSnap,
  });
  await tick();

  // BEFORE impact fires: enemy HP stays at pre-turn 10, and Victory modal is NOT prematurely blocking the blow!
  assert.equal(ui.stage.attacks.length, 1);
  assert.equal(one('[data-v2-hp="enemy"]').textContent, `10 / ${beforeP1.p2.party[0].maxHp}`);
  assert.equal(all('[aria-label="对战结算"]').length, 0);

  // Fire impact callback -> HP drops at exact hit frame!
  await act(async () => {
    ui.stage.pending.attackResolvers[0].entry.apply();
  });
  assert.equal(one('[data-v2-hp="enemy"]').textContent, `0 / ${beforeP1.p2.party[0].maxHp}`);

  // Finish attack timeline -> faint animation begins; settlement still waits for KO animation
  await act(async () => {
    ui.stage.pending.attackResolvers[0].resolve();
  });
  await act(async () => { ui.advance(250); });
  assert.deepEqual(ui.stage.faints, ['enemy']);
  assert.equal(all('[aria-label="对战结算"]').length, 0);

  // Finish faint animation -> settlement appears cleanly!
  await act(async () => {
    ui.stage.pending.faintResolvers[0].resolve();
  });
  await act(async () => { ui.advance(300); });
  const settlement = one('[aria-label="对战结算"]');
  assert.equal(settlement.dataset.pvpSettlement, '1');
  assert.equal(settlement.dataset.pvpOutcome, 'victory');
  assert.equal(settlement.querySelector('.v2-bat-pvp-result-tile'), null);
  assert.ok(settlement.querySelector('img[src*="sunny_settlement_board.png"]'));
  assert.ok(settlement.querySelector('img[src*="reward_ribbon_v2.png"]'));
  assert.ok(settlement.querySelector('img[src*="stat_up.png"]'));
  assert.match(settlement.textContent, /对战大胜利/);
  assert.match(settlement.textContent, /1000 → 1016 \(\+16\)/);
});

test('PvpBattleV2 cancels an in-flight turn animation cleanly when an authoritative reconnect snapshot arrives', async (t) => {
  const ui = setupPvpV2(t, { holdAttacks: true });
  const first = validateFairBuilds([{ speciesId: 'huoxintu', skillIds: ['huohua'], gender: 'M', nature: '平常', evs: blank }]).normalizedParty;
  const second = validateFairBuilds([{ speciesId: 'youyalu', skillIds: ['zhuangji'], gender: 'M', nature: '平常', evs: blank }]).normalizedParty;
  const state = arena(first, second);
  const beforeP1 = buildBattleSnapshot(state, 'p1', 100);
  const resolved = turn(state, attack(0), attack(0), 0.7);
  const afterP1 = buildBattleSnapshot(state, 'p1', 200);

  ui.show();
  await tick();
  ui.receive({ type: 'pvp_match_found', roomId: beforeP1.roomId, mode: 'ranked_fair', snapshot: beforeP1 });
  await tick();
  ui.receive({
    type: 'pvp_turn_resolved',
    roomId: beforeP1.roomId,
    turn: 1,
    order: resolved.order,
    wasSpeedTie: resolved.wasSpeedTie,
    events: resolved.events,
    snapshot: afterP1,
  });
  await tick();
  // Animation paused mid-turn -> enemy still at full HP
  assert.equal(one('[data-v2-hp="enemy"]').textContent, `${beforeP1.p2.party[0].hp} / ${beforeP1.p2.party[0].maxHp}`);

  // Authoritative reconnect snapshot arrives -> snaps display immediately to post-turn HP
  ui.receive({ type: 'pvp_snapshot', snapshot: afterP1 });
  await tick();
  assert.equal(one('[data-v2-hp="enemy"]').textContent, `${afterP1.p2.party[0].hp} / ${afterP1.p2.party[0].maxHp}`);
});

test('PvpBattleV2 shares 1x/2x battle speed, honors screenShakeEnabled, opens log drawer, and falls back to classic PvpBattleView on WebGL failure', async (t) => {
  const ui = setupPvpV2(t, { screenShakeEnabled: false });
  const server = match(t, ui);
  ui.show();
  await tick();
  choose('开始对战');
  await tick();
  server.deliver();
  server.queue();
  await tick();

  assert.ok(one('[data-v2-pvp-battle="1"]'));
  assert.equal(ui.stage.options.getScreenShake(), false);
  assert.equal(ui.stage.options.getPlaybackSpeed(), 1);

  // Toggle 2x speed and verify persistence shared with PVE battleSetup
  click(one('[aria-label="切换战斗倍速"]'));
  assert.equal(ui.stage.options.getPlaybackSpeed(), 2);
  assert.equal(initialBattleSpeed(), 2);

  // Log drawer opens and closes via Escape
  click(one('[data-v2-hex="log"]'));
  assert.ok(one('[aria-label="本场战况记录"]'));
  assert.equal(key('Escape'), true);
  assert.equal(all('[aria-label="本场战况记录"]').length, 0);

  // Simulated WebGL context loss falls back cleanly to classic PvpBattleView without losing match state
  await act(async () => {
    ui.stage.options.onError('图形上下文丢失');
  });
  await tick();
  assert.equal(ui.fallbacks, 1);
  assert.ok(one('.pvp-gh-battle'));
  assert.match(ui.toasts.at(-1), /经典轻量战斗画面/);
  assert.match(text(), /我方 · 小星/);
});

test('planPvpTurnBeats structures switch, crit/recoil/drain attacks, misses, buffs, faints, and status ticks without fragile text regexes', () => {
  const events = [
    { kind: 'switch', side: 'p2', petIndex: 1, text: '对手换上了新伙伴' },
    { kind: 'skill_use', side: 'p1', skillId: 'huohua', text: '无常规格式文案' },
    { kind: 'damage', side: 'p2', skillId: 'huohua', damage: 88, isCrit: true, effectiveness: 2, effectivenessTag: 'strong', text: '重击' },
    { kind: 'heal', side: 'p1', heal: 22, text: '吸取回复' },
    { kind: 'damage', side: 'p1', damage: 15, text: '反冲自伤' },
    { kind: 'skill_use', side: 'p2', skillId: 'zhuangji', text: '对手出招' },
    { kind: 'miss', side: 'p2', skillId: 'zhuangji', text: '被躲开了' },
    { kind: 'end_of_turn_status', side: 'p2', damage: 12, text: '灼伤扣血' },
    { kind: 'faint', side: 'p2', petIndex: 1, text: '倒下了' },
  ];

  const beats = planPvpTurnBeats(events, 'p1');
  assert.deepEqual(
    beats.map((b) => b.type),
    ['switch', 'attack', 'status_tick', 'attack', 'status_tick', 'faint'],
  );
  assert.equal(beats[0].visualSide, 'enemy');
  assert.equal(beats[0].petIndex, 1);
  assert.equal(beats[1].attackerSide, 'player');
  assert.equal(beats[1].defenderSide, 'enemy');
  assert.equal(beats[1].damage, 88);
  assert.equal(beats[1].healAmount, 22);
  assert.equal(beats[1].isCrit, true);
  assert.equal(beats[1].effectivenessTag, 'strong');
  assert.equal(beats[2].visualSide, 'player');
  assert.equal(beats[2].damage, 15);
  assert.equal(beats[3].missed, true);
  assert.equal(beats[3].damage, 0);
  assert.equal(beats[3].statDeltaSummary, '未命中！');
  assert.equal(beats[4].visualSide, 'enemy');
  assert.equal(beats[4].damage, 12);
  assert.equal(beats[5].visualSide, 'enemy');
});

test('architecture guard: every battle renderer in App.tsx (PVE and PVP) honors v2BattleEnabled', () => {
  const appSrc = fs.readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8');
  assert.match(appSrc, /v2BattleEnabled\s*\?\s*\(\s*<BattleV2Adapter/m);
  assert.match(appSrc, /<PvpArenaModal[\s\S]*?v2BattleEnabled=\{v2BattleEnabled\}/m);
  const arenaSrc = fs.readFileSync(new URL('../../../src/features/pvp/PvpArenaModal.tsx', import.meta.url), 'utf8');
  assert.match(arenaSrc, /if\s*\(v2BattleEnabled\s*&&\s*!v2BattleFallback\)\s*\{\s*return\s*\(\s*<PvpBattleV2/m);
});

test('PvpBattleV2 review invariants: stats sit in player wing flex flow, top HUD buttons receive pointer events, room code stays out of round pill, and match-end never claims waiting for opponent switch', async (t) => {
  const ui = setupPvpV2(t);
  const first = validateFairBuilds([
    { speciesId: 'zhenyagusi', skillIds: ['longzhinu'], gender: 'M', nature: '固执', evs: blank },
    { speciesId: 'bobo', skillIds: ['zhuangji'], gender: 'M', nature: '平常', evs: blank },
    { speciesId: 'huobaotu', skillIds: ['zhuangji'], gender: 'M', nature: '固执', evs: blank },
  ]).normalizedParty;
  const second = validateFairBuilds([
    { speciesId: 'bobo', skillIds: ['zhuangji'], gender: 'F', nature: '平常', evs: blank },
  ]).normalizedParty;

  const state = arena(first, second);
  state.roomCode = 'YM9X9G';
  state.p2.party[0].hp = 10;
  const before = buildBattleSnapshot(state, 'p1', 100);
  const resolved = turn(state, attack(0), attack(0), 0.7);
  const after = buildBattleSnapshot(state, 'p1', 200);

  ui.show();
  await tick();
  ui.receive({ type: 'pvp_match_found', roomId: before.roomId, mode: 'ranked_fair', snapshot: before });
  await tick();

  // 1. Live stats pill is rendered inside .v2-bat-wing-wrap--player directly below .v2-bat-sub-row--player (not absolute)
  const playerWrap = one('.v2-bat-wing-wrap--player');
  const subRow = one('.v2-bat-sub-row--player', playerWrap);
  const statsStrip = one('[data-testid="pvp-live-stats"]', playerWrap);
  assert.equal(statsStrip.parentElement, playerWrap);
  assert.equal(subRow.nextElementSibling, statsStrip);

  // 2. Round pill omits room code so it fits cleanly between wings; room code renders in its own tag
  const roundPill = one('.v2-bat-pvp-round-pill');
  assert.doesNotMatch(roundPill.textContent, /YM9X9G/);
  assert.match(one('.v2-bat-pvp-room-tag').textContent, /YM9X9G/);

  // 3. CSS invariants: .v2-bat-pvp-stats is non-absolute; every button inside .v2-bat-top has pointer-events: auto;
  //    and .v2-bat-pvp-round-pill caps width <= 118px so it cannot overlap the dual wing frames.
  const cssSrc = fs.readFileSync(new URL('../../../src/v2/battle/BattleV2.css', import.meta.url), 'utf8');
  const statsRule = cssSrc.match(/\.v2-bat-pvp-stats\s*\{([^}]*)\}/);
  assert.ok(statsRule, 'Expected .v2-bat-pvp-stats CSS rule');
  assert.doesNotMatch(statsRule[1], /position\s*:\s*absolute/i);
  const resyncRule = cssSrc.match(/\.v2-bat-pvp-resync-btn\s*\{([^}]*)\}/);
  assert.ok(resyncRule, 'Expected .v2-bat-pvp-resync-btn CSS rule');
  assert.match(resyncRule[1], /pointer-events\s*:\s*auto/i);
  const roundRule = cssSrc.match(/\.v2-bat-pvp-round-pill\s*\{([^}]*)\}/);
  assert.ok(roundRule, 'Expected .v2-bat-pvp-round-pill CSS rule');
  const maxW = roundRule[1].match(/max-width\s*:\s*(\d+)px/i);
  assert.ok(maxW && Number(maxW[1]) <= 118, 'Round pill max-width must stay <= 118px');

  // Every rendered <button> under .v2-bat-top must carry a class with explicit pointer-events: auto
  const topButtons = all('.v2-bat-top button');
  assert.ok(topButtons.length >= 2, 'Expected speed + resync buttons in top HUD');
  for (const btn of topButtons) {
    const classes = [...btn.classList];
    const hasAuto = classes.some((cls) => {
      const m = cssSrc.match(new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`));
      return Boolean(m && /pointer-events\s*:\s*auto/i.test(m[1]));
    });
    assert.ok(hasAuto, `Button .${classes.join('.')} inside .v2-bat-top must declare pointer-events: auto`);
  }

  // 4. After final opponent faints and match ends, bottom console never says waiting for opponent switch
  const endedSnap = { ...after, phase: 'ended', winnerUserId: before.p1.userId, endReason: 'ko' };
  ui.receive({
    type: 'pvp_turn_resolved',
    roomId: before.roomId,
    turn: 1,
    order: resolved.order,
    wasSpeedTie: resolved.wasSpeedTie,
    events: resolved.events,
    snapshot: after,
  });
  ui.receive({
    type: 'pvp_match_end',
    roomId: before.roomId,
    mode: before.mode,
    season: 'S0',
    reason: 'ko',
    winnerUserId: before.p1.userId,
    turns: 1,
    durationMs: 4000,
    ratingBefore: 1000,
    ratingAfter: 1020,
    ratingDelta: 20,
    snapshot: endedSnap,
  });
  await tick();
  await act(async () => { ui.advance(400); });
  await tick();
  await act(async () => { ui.advance(400); });
  await tick();

  assert.match(one('[aria-label="对战结算"]').textContent, /对战大胜利！/);
  assert.doesNotMatch(text(), /正在等待对手派出下一位伙伴/);
  assert.match(text(), /本场对决已结束/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, key, one } from '../dom.mjs';
import { button, choose, findButton, text, tick } from '../menus/kit.mjs';
import { createDefaultFairTeam } from '../../../src/features/pvp/pvpClient.ts';
import { casual, ranked, rig } from './bench.mjs';
import { match } from './local.mjs';

const result = () => one('[aria-label="对战结算"]');
const skills = () => all('.pvp-gh-skill-card');
const turns = () => one('[aria-label="回合倒计时"]').textContent;
async function play(t, options = {}) {
  const ui = rig(t, options);
  const server = match(t, ui);
  ui.show();
  await tick();
  choose('开始对战');
  await tick();
  server.deliver();
  assert.equal(server.rooms.getStats().queuedRankedFair, 1);
  server.queue();
  assert.equal(server.rooms.getStats().activeRooms, 1);
  return { ui, server };
}

test('the live client queues, chooses a move once by keyboard and renders the resolved turn, PP and log', async t => {
  const { ui, server } = await play(t);
  assert.equal(ui.client.getState().serverTimeOffsetMs, 3500);
  assert.equal(turns(), '剩余 20 秒');
  assert.match(text(), /我方 · 小星/);
  assert.match(text(), /对手 · 小雨/);
  assert.deepEqual(ui.tracks, [['boss', 0.15]]);
  assert.deepEqual(all('.pvp-gh-skill-name').map(el => el.textContent), ['小叶吸取', '飞叶快刀', '藤蔓束缚', '撞击']);
  assert.match(text(), /轮到你啦/);
  server.advance(12000);
  assert.equal(turns(), '剩余 8 秒');
  server.advance(4000);
  assert.equal(turns(), '剩余 4 秒');
  assert.doesNotMatch(text(), /轮到你啦/);
  assert.equal(key('1', { isComposing: true }), false);
  assert.equal(key('1'), true);
  assert.equal(key('2'), false);
  assert.equal(ui.sent.length, 2);
  assert.deepEqual(ui.sent.at(-1), { type: 'pvp_action', roomId: 'test-game-1', turn: 1, action: 'skill', index: 0 });
  server.deliver();
  assert.match(text(), /已选择【小叶吸取】，等待对手出招/);
  assert.equal(skills().length, 0);
  server.move('skill');
  assert.equal(turns(), '剩余 20 秒');
  assert.match(text(), /第 2 回合/);
  assert.deepEqual(all('.pvp-gh-hp-val').map(n => n.textContent), ['320/356', '336/356']);
  assert.equal(one('.pvp-gh-skill-pp').textContent, 'PP 24/25');
  server.advance(205);
  assert.equal(one('.bf13-dmg-num--weak').textContent, '-38');
  server.advance(860);
  assert.deepEqual(all('.bf13-dmg-num').map(n => n.textContent), ['-38', '-36', '+18']);
  server.advance(1200);
  assert.equal(all('.bf13-dmg-num').length, 0);
  choose(/^战况记录/);
  const drawer = one('[aria-label="本场战况记录"]');
  assert.match(drawer.textContent, /同速交替先手/);
  assert.match(drawer.textContent, /吸取并回复了 18 点体力/);
  choose('收起', drawer);
  choose(/^战况记录/);
  assert.equal(key('Escape'), true);
  assert.equal(all('[aria-label="本场战况记录"]').length, 0);
  assert.equal(key('Escape'), true);
  assert.match(ui.toasts.at(-1), /认输/);
  assert.deepEqual(ui.events, []);
  choose('换精灵');
  assert.equal(key('1'), false);
  assert.equal(one('.pvp-gh-bench-card--active').disabled, true);
  assert.equal(one('.pvp-gh-bench-strong').textContent, '强');
  choose(/炎晶兔/);
  assert.match(text(), /准备换上【炎晶兔】/);
  server.deliver();
  server.move('skill', 3);
  assert.equal(one('.pvp-gh-nameplate--self').textContent, '炎晶兔');
  assert.match(text(), /第 3 回合/);
  assert.equal(ui.client.getState().pendingAction, null);
  choose('认输');
  assert.equal(key('Escape'), true);
  assert.equal(findButton('确认认输'), undefined);
  choose('认输');
  choose('继续打');
  choose('认输');
  choose('确认认输');
  assert.deepEqual(ui.sent.at(-1), { type: 'pvp_action', roomId: 'test-game-1', turn: 3, action: 'forfeit', index: 0 });
  server.deliver();
  assert.match(result().textContent, /惜败一局/);
  assert.match(result().textContent, /1000 → 984 \(-16\)/);
  assert.equal(ui.effects.at(-1), 'errorBuzz');
  assert.equal(server.store.getRating(1, ranked).losses, 1);
  assert.deepEqual(ui.telemetry.at(-1), [
    'pvp_match_end',
    {
      roomId: 'test-game-1',
      mode: ranked,
      reason: 'forfeit',
      result: 'loss',
      turns: 3,
      durationMs: 18265,
      ratingDelta: -16,
    },
  ]);
  choose('返回竞技场', result());
  await tick();
  assert.equal(ui.client.getState().view, 'lobby');
  assert.equal(ui.client.getState().battleLog.length, 0);
  assert.equal(ui.client.getState().view, 'lobby');
  choose('荣誉榜');
  await tick();
  assert.match(text(), /984/);
  assert.deepEqual(ui.tracks.at(-1), ['town', 0.25]);
});

test('reconnect locks input, resumes the specific room and keeps a submitted move pending until the reply', async t => {
  const { ui, server } = await play(t);
  const roomId = ui.client.getState().snapshot.roomId;
  ui.status('disconnected');
  assert.match(text(), /网络暂时断开/);
  assert.ok(skills().every(item => item.disabled));
  assert.equal(key('1'), false);
  assert.deepEqual(ui.telemetry.at(-1), ['pvp_disconnect', { roomId, mode: ranked, phase: 'active', turn: 1 }]);
  choose('重新同步');
  assert.deepEqual(ui.sent.at(-1), { type: 'pvp_reconnect', roomId });
  server.deliver();
  ui.status('connected');
  server.deliver();
  assert.match(text(), /重新同步至第 1 回合/);
  assert.ok(skills().every(item => !item.disabled));
  act(() => { skills()[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
  assert.equal(ui.effects.at(-1), 'uiHover');
  click(skills()[1]);
  server.deliver();
  assert.equal(ui.sent.at(-1).index, 1);
  choose('重新同步战况');
  server.deliver();
  assert.match(text(), /已选择【飞叶快刀】/);
  ui.receive({ type: 'pvp_error', code: 'ACTION_ALREADY_SUBMITTED', message: '本回合指令已提交，请等待结算' });
  assert.match(text(), /本回合指令已提交/);
  choose('知道了');
  assert.match(text(), /已选择【飞叶快刀】/);
  server.move('forfeit');
  assert.match(result().textContent, /对战大胜利/);
  assert.match(result().textContent, /对手主动认输/);
  assert.match(result().textContent, /1000 → 1016 \(\+16\)/);
  assert.equal(ui.effects.filter(s => s === 'victoryFanfare').length, 1);
  choose('再来一局！', result());
  await tick();
  server.deliver();
  assert.equal(ui.client.getState().queuedMode, ranked);
  assert.equal(server.rooms.getStats().queuedRankedFair, 1);
  assert.deepEqual(ui.sent.at(-1).fairBuilds, createDefaultFairTeam());
  assert.equal(ui.uploads().length, 0);
});

test('opponent grace time is visible and actual expiry settles the match before Escape returns to the lobby', async t => {
  const { ui, server } = await play(t, { priorTrack: null });
  server.disconnect();
  assert.match(text(), /还剩 30 秒/);
  server.advance(15000);
  assert.match(text(), /还剩 15 秒/);
  server.advance(15000);
  assert.match(result().textContent, /对手断线超过 30 秒/);
  assert.equal(server.rooms.getStats().activeRooms, 0);
  assert.equal(key('Escape'), true);
  await tick();
  assert.equal(ui.client.getState().view, 'lobby');
  assert.equal(findButton('重新同步战况'), undefined);
  assert.deepEqual(ui.tracks.at(-1), [null, 0.25]);
});

test('a casual guest sees the host from side two, can play a friend match and never loses ranking points', async t => {
  const ui = rig(t, { priorTrack: 'battle' });
  const server = match(t, ui);
  server.rival({ type: 'pvp_room_create', mode: casual, nickname: '小雨', party: ui.save.party });
  const { roomCode } = server.peer.at(-1);
  ui.show({ autoJoinRoomCode: roomCode });
  await tick();
  server.deliver();
  assert.equal(ui.client.getState().snapshot.yourSide, 'p2');
  assert.match(text(), /房号 QA1234/);
  assert.match(text(), /自由友谊赛/);
  assert.match(one('.pvp-gh-hud-side--left').textContent, /我方 · 小星/);
  assert.match(one('.pvp-gh-hud-side--right').textContent, /对手 · 小雨/);
  assert.deepEqual(ui.tracks.at(-1), ['battle', 0.15]);
  choose('换精灵');
  choose('出招');
  assert.equal(key('4'), false);
  server.move('forfeit');
  assert.match(result().textContent, /友谊赛.*1000 → 1000 \(不扣分\)/);
  assert.equal(server.store.getRating(1, casual).wins, 1);
  ui.status('disconnected');
  choose('再来一局！', result());
  await tick();
  assert.match(ui.toasts.at(-1), /离线状态/);
  assert.deepEqual(ui.tracks.at(-1), ['town', 0.25]);
  assert.equal(ui.sent.length, 1);
});

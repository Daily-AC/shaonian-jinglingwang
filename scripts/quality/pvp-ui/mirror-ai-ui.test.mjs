import assert from 'node:assert/strict';
import { test } from 'node:test';
import { one } from '../dom.mjs';
import { button, choose, text, tick } from '../menus/kit.mjs';
import { createDefaultFairTeam } from '../../../src/features/pvp/pvpClient.ts';
import { ranked, rig } from './bench.mjs';
import { match } from './local.mjs';

test('lobby displays live human counts and 40s soft bot offer bar without leaving queue', async (t) => {
  const ui = rig(t);
  ui.show();
  await tick();

  choose('开始对战');
  await tick();

  ui.receive({
    type: 'pvp_queued',
    mode: ranked,
    queueSize: 3,
    activeMatchCount: 2,
    queuedAt: Date.now() - 40_000,
  });
  assert.match(text(), /排队 3 人 · 对战中 2 桌/);

  ui.receive({
    type: 'pvp_queue_status',
    mode: ranked,
    queueSize: 1,
    activeMatchCount: 3,
  });
  assert.match(text(), /排队 1 人 · 对战中 3 桌/);

  ui.receive({
    type: 'pvp_bot_offer',
    mode: ranked,
    waitedMs: 40_000,
    dailyRatedRemaining: 2,
    dailyRatedLimit: 3,
    ratingCap: 1300,
    isAboveRatingCap: false,
    ratedEligible: true,
    difficulty: 'standard',
    hintText: '当前暂无空闲真人，可立即挑战【镜像AI】（胜约折半加分 · 今日剩余 2/3 次），或继续等待真人',
  });
  assert.match(text(), /今日剩余 2\/3 次/);
  assert.ok(button('挑战镜像 AI'));
  assert.ok(button('继续等真人'));
  assert.ok(button('取消匹配'));

  // Clicking "继续等真人" dismisses offer and stays in queue
  choose('继续等真人');
  assert.deepEqual(ui.sent.at(-1), { type: 'pvp_decline_bot_offer' });
  assert.equal(ui.client.getState().botOffer, null);
  assert.equal(ui.client.getState().queuedMode, ranked);

  // Re-receive offer and click "挑战镜像 AI"
  ui.receive({
    type: 'pvp_bot_offer',
    mode: ranked,
    waitedMs: 40_000,
    dailyRatedRemaining: 2,
    dailyRatedLimit: 3,
    ratingCap: 1300,
    isAboveRatingCap: false,
    ratedEligible: true,
    difficulty: 'standard',
    hintText: '当前暂无空闲真人，可立即挑战【镜像AI】（胜约折半加分 · 今日剩余 2/3 次），或继续等待真人',
  });
  choose('挑战镜像 AI');
  assert.deepEqual(ui.sent.at(-1), { type: 'pvp_accept_bot_offer' });
});

test('end-to-end mirror AI battle renders 【镜像AI】 badges and rating explanation notes in classic battle view', async (t) => {
  const ui = rig(t);
  const server = match(t, ui, { botOfferDelayMs: 40_000, botThinkDelayRangeMs: [1000, 1200] });
  // Seed real player 2's fair team so mirror AI clones it
  server.store.saveFairTeam(2, createDefaultFairTeam());

  ui.show({ v2BattleEnabled: false });
  await tick();

  choose('开始对战');
  await tick();
  server.deliver();
  assert.match(text(), /排队 1 人 · 对战中 0 桌/);

  // Advance 40s -> real server pushes pvp_bot_offer
  server.advance(40_000);
  assert.ok(button('挑战镜像 AI'));
  assert.match(text(), /今日剩余 3\/3 次/);

  // Accept offer -> real server starts mirror AI battle
  choose('挑战镜像 AI');
  server.deliver();

  assert.equal(ui.client.getState().view, 'battle');
  assert.match(text(), /【镜像AI】/);
  assert.match(text(), /复制自 小雨 的阵容/);

  // Forfeit to inspect match end overlay with bot_half note
  choose('认输');
  choose('确认认输');
  server.deliver();

  const resultEl = one('[aria-label="对战结算"]');
  assert.equal(resultEl.dataset.pvpSettlement, '1');
  assert.equal(resultEl.dataset.pvpOutcome, 'defeat');
  assert.ok(resultEl.querySelector('img[src*="story_choice_fire.png"]'));
  assert.ok(resultEl.querySelector('img[src*="stat_down.png"]'));
  assert.equal(resultEl.querySelector('.pvp-gh-result-tile'), null);
  assert.match(resultEl.textContent, /【镜像AI】/);
  assert.match(resultEl.textContent, /复制自 小雨 的阵容/);
  assert.match(resultEl.textContent, /折半计分/);
  assert.match(resultEl.textContent, /1\/3/);
  assert.match(resultEl.textContent, /-8/);

  // Verify ranked friend room also clearly shows "好友约战不计排位分" and 0 rating delta
  choose('返回竞技场');
  choose('好友房');
  choose('创建房间');
  await tick();
  server.deliver();
  const roomCode = ui.client.getState().createdRoom.roomCode;
  server.rival({ type: 'pvp_room_join', roomCode, fairBuilds: createDefaultFairTeam() });
  assert.equal(ui.client.getState().view, 'battle');
  server.move('forfeit', 0);

  const friendResult = one('[aria-label="对战结算"]');
  assert.match(friendResult.textContent, /好友约战不计排位分/);
  assert.match(friendResult.textContent, /992 → 992/);
});

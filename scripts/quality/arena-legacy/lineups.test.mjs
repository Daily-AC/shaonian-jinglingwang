import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, one } from '../dom.mjs';
import { button, choose, findButton, text } from '../menus/kit.mjs';
import { getSpecies } from '../../../src/data/sprites.ts';
import { calcStats } from '../../../src/engine/core.ts';
import { COSTUMES_BY_ID } from '../../../src/data/world.ts';
import { SKILLS } from '../../../src/data/skills.ts';
import { arena, roster } from './arena.mjs';

test('the default coach opens a race and changing the requested mode reaches each real challenge', (t) => {
  const { g, patch, original, matches } = arena(t);
  for (const [mode, title, primary] of [
    ['tianji', '田忌赛马', '出战第 1 场！'],
    ['brawl', '精灵大乱斗', '开始大乱斗！'],
    ['illusion', '幻象大作战', '挑战幻象！'],
    ['tower', '梦幻之塔', /^拉下拉杆/],
    ['king', '王者之战', /^出战 12 强/],
  ]) {
    if (mode !== 'tianji') patch({ initialMode: mode });
    assert.ok(text().includes(title));
    assert.equal(button(primary).disabled, false);
    assert.equal(all('[role=dialog]').length, 1);
  }
  choose('关闭');
  assert.deepEqual(g.events, [['close']]);
  assert.deepEqual(matches, []);
  assert.deepEqual(g.save, original);
});

test('a short race roster borrows missing teammates by slot and never heals or spends the original pet', (t) => {
  const save = roster(12);
  const lead = save.party[0];
  lead.hp = 0;
  lead.skillPps[lead.skillIds[0]] = 0;
  const { matches, g, rounds, original } = arena(t, 'tianji', { save, launch: () => false });
  assert.match(text(), /租借·暖鹦鹉/);
  assert.match(text(), /租借·波波/);
  assert.ok(!findButton('换一只出战精灵'));
  choose('出战第 1 场！');
  const first = matches[0];
  assert.equal(first.mode, 'tianji');
  assert.equal(first.meta.roundIndex, 0);
  assert.equal(first.enemyTeam.length, 1);
  assert.equal(first.playerOverrideTeam.length, 1);
  assert.deepEqual([first.rewardPearls, first.rewardStamps, first.rewardItems], [2800, 1, undefined]);
  const fighter = first.playerOverrideTeam[0];
  assert.equal(fighter.uid, lead.uid);
  assert.equal(fighter.hp, calcStats(fighter, COSTUMES_BY_ID[save.equippedCostumeId].bonus).hp);
  for (const id of fighter.skillIds) assert.equal(fighter.skillPps[id], SKILLS[id].pp);
  fighter.ivs.hp = 0;
  fighter.evs.atk = 12;
  fighter.skillPps[fighter.skillIds[0]] = 0;
  fighter.skillIds.length = 0;
  fighter.learnedSkillIds.length = 0;
  fighter.charms[0] = 'sample';
  assert.deepEqual(g.save, original);
  choose('互换第 1 场与第 2 场的出战精灵');
  assert.deepEqual(rounds.at(-1).playerOrderUids, ['trial_1', lead.uid, 'trial_2']);
  choose('出战第 1 场！');
  const trial = matches.at(-1).playerOverrideTeam[0];
  assert.deepEqual([trial.uid, trial.speciesId, trial.level], ['trial_1', 'nuanyingwu', 11]);
  assert.deepEqual(g.save, original);
  assert.equal(g.changes, 0);
});

test('a race formation cannot duplicate teammates or rearrange a completed leg; the deciding leg advertises its bonus', (t) => {
  const save = roster(24, 11, 47, 16, 19);
  const { rounds, matches, g, patch, original } = arena(t, 'tianji', { save });
  choose('换一只出战精灵');
  assert.deepEqual(rounds.at(-1).playerOrderUids, ['fixture_3', 'fixture_1', 'fixture_2']);
  choose('换一只出战精灵');
  choose('换一只出战精灵');
  const order = rounds.at(-1);
  assert.deepEqual(order.playerOrderUids, ['fixture_0', 'fixture_1', 'fixture_2']);
  assert.equal(new Set(order.playerOrderUids).size, 3);
  const afterWin = { ...order, round: 1, playerWins: 1, results: ['win', null, null] };
  patch({ tianjiMatch: afterWin });
  assert.match(text(), /我方获胜/);
  const locked = button('互换第 1 场与第 2 场的出战精灵');
  assert.equal(locked.disabled, true);
  const count = rounds.length;
  click(locked);
  assert.equal(rounds.length, count);
  choose('互换第 2 场与第 3 场的出战精灵');
  const revised = rounds.at(-1);
  assert.deepEqual(revised.playerOrderUids, ['fixture_0', 'fixture_2', 'fixture_1']);
  patch({ tianjiMatch: revised });
  choose('出战第 2 场！');
  const second = matches[0];
  assert.equal(second.playerOverrideTeam[0].uid, 'fixture_2');
  assert.equal(second.enemyTeam[0].speciesId, revised.enemyOrder[1].speciesId);
  assert.equal(second.enemyTeam[0].level, revised.enemyOrder[1].level);
  assert.deepEqual(
    [second.rewardPearls, second.rewardStamps, second.rewardItems],
    [9000, 3, [{ itemId: 'donut_mid', count: 2 }]],
  );
  const tied = { ...revised, round: 2, enemyWins: 1, results: ['win', 'lose', null] };
  patch({ tianjiMatch: tied });
  assert.match(text(), /惜败/);
  choose('出战第 3 场！');
  assert.equal(matches[1].meta.roundIndex, 2);
  assert.equal(matches[1].enemyTeam[0].level, revised.enemyOrder[2].level);
  assert.deepEqual(g.save, original);
});

test('completed races restart only on request, including a two-loss series and a deciding third match', (t) => {
  const { rounds, matches, g, patch, original } = arena(t, 'tianji', { save: roster(95, 95, 95), roll: 0.1 });
  choose('刷新对手');
  const clean = rounds.at(-1);
  const upper = clean.enemyOrder.find((opponent) => opponent.tier === '上等马');
  assert.equal(upper.level, 100);
  assert.equal(upper.isShiny, true);
  for (const [results, message] of [
    [['lose', 'lose', null], /差一点点/],
    [['win', 'win', null], /大获全胜/],
    [['win', 'lose', 'win'], /大获全胜/],
  ]) {
    const completed = {
      ...clean,
      results,
      round: results.filter(Boolean).length,
      playerWins: results.filter((r) => r === 'win').length,
      enemyWins: results.filter((r) => r === 'lose').length,
    };
    patch({ tianjiMatch: completed });
    assert.match(text(), message);
    g.advance(5);
    choose('再开新一轮！');
    const reset = rounds.at(-1);
    assert.deepEqual(
      [reset.playerWins, reset.enemyWins, reset.round, reset.results],
      [0, 0, 0, [null, null, null]],
    );
    assert.notEqual(reset.seriesId, clean.seriesId);
  }
  assert.equal(matches.length, 0);
  assert.equal(g.changes, 0);
  assert.deepEqual(g.save, original);
  assert.match(g.toasts.at(-1), /重新安排/);
});

test('stale race references use a live teammate or a rental and a missing shiny preview falls back without rewriting the fighter', (t) => {
  const save = roster(22);
  const { rounds, patch, matches, g, original } = arena(t, 'tianji', { save });
  choose('刷新对手');
  const series = {
    ...rounds[0],
    playerOrderUids: ['gone', 'old', 'trial_2'],
    enemyOrder: [
      { speciesId: 'huobaotu', level: 30, isShiny: true, tier: '上等马' },
      { speciesId: 'bobo', level: 22, tier: '中等马' },
      { speciesId: 'xiaoshun', level: 10, tier: '下等马' },
    ],
  };
  patch({ tianjiMatch: series });
  const originalImage = one('img[src$="huobaotu_shiny.png"]');
  act(() => originalImage.dispatchEvent(new Event('error')));
  const fallback = one('img[src$="huobaotu.png"]');
  assert.match(fallback.style.filter, /hue-rotate/);
  act(() => fallback.dispatchEvent(new Event('error')));
  assert.ok(fallback.isConnected);
  choose('出战第 1 场！');
  assert.equal(matches[0].playerOverrideTeam[0].uid, save.party[0].uid);
  assert.equal(matches[0].enemyTeam[0].isShiny, true);
  patch({ tianjiMatch: { ...series, round: 1, enemyWins: 1, results: ['lose', null, null] } });
  choose('出战第 2 场！');
  assert.equal(matches[1].playerOverrideTeam[0].uid, 'trial_1');
  assert.deepEqual(g.save, original);
});

test('three brawl difficulties keep their shown opponents, scale from the strongest three and do not spend stamina at entry', (t) => {
  const save = roster(5, 18, 40, 62);
  save.stamina = 0;
  save.party[0].nickname = '领队';
  const { matches, g, original, random } = arena(t, 'brawl', { save, roll: 0.75, launch: () => false });
  assert.match(text(), /领队/);
  const seen = () =>
    all('img[src*="/sprites/"]')
      .slice(-3)
      .map((img) => img.alt);
  const before = seen();
  random.mock.mockImplementation(() => 0.1);
  choose('换一批对手');
  assert.notDeepEqual(seen(), before);
  for (const [option, lv, pearls, stamps, ev, mult] of [
    [/^轻松/, 37, 2400, 0, 6, 1],
    [/^标准/, 40, 4200, 1, 12, 1.2],
    [/^热血/, 44, 7200, 2, 18, 1.45],
  ]) {
    choose(option);
    choose('特攻');
    choose('开始大乱斗！');
    const payload = matches.at(-1);
    assert.equal(payload.mode, 'brawl');
    assert.deepEqual(
      payload.enemyTeam.map((p) => getSpecies(p.speciesId).name),
      seen(),
    );
    assert.equal(new Set(payload.enemyTeam.map((p) => p.speciesId)).size, 3);
    assert.deepEqual(
      payload.enemyTeam.map((p) => p.level),
      [lv, lv, lv],
    );
    assert.equal(
      payload.enemyTeam.every((p) => p.isShiny),
      lv === 44,
    );
    assert.deepEqual(
      [payload.rewardPearls, payload.rewardStamps, payload.rewardExpMult],
      [pearls, stamps, mult],
    );
    assert.equal(payload.meta.evStat, 'spatk');
    assert.equal(payload.meta.evReward, ev);
    assert.equal(payload.playerOverrideTeam, undefined);
  }
  assert.deepEqual(g.save, original);
  assert.equal(g.changes, 0);
});

test('every visible training choice selects one stat rather than allocating anything before victory', (t) => {
  const { g, matches } = arena(t, 'brawl');
  for (const [label, stat] of [
    ['体力', 'hp'],
    ['攻击', 'atk'],
    ['防御', 'def'],
    ['特攻', 'spatk'],
    ['特防', 'spdef'],
    ['速度', 'spd'],
  ]) {
    choose(label);
    choose('开始大乱斗！');
    const match = matches.at(-1);
    assert.deepEqual(match.meta, { subMode: 'brawl', difficulty: 'normal', evStat: stat, evReward: 12 });
    assert.equal(match.enemyTeam[0].level, 8);
  }
  assert.equal(g.changes, 0);
});

test('a legacy role with no active companions can inspect the center without the preview writing a team to the save', (t) => {
  const save = roster();
  save.party = [];
  const { g, matches, patch, original } = arena(t, 'tianji', { save, launch: () => false });
  assert.equal((text().match(/租借·/g) ?? []).length, 3);
  choose('出战第 1 场！');
  assert.equal(matches[0].playerOverrideTeam[0].uid, 'trial_0');
  patch({ initialMode: 'brawl' });
  assert.equal((text().match(/空位/g) ?? []).length, 3);
  choose('开始大乱斗！');
  assert.equal(matches[1].enemyTeam.length, 3);
  assert.equal(matches[1].playerOverrideTeam, undefined);
  assert.deepEqual(g.save, original);
  assert.equal(g.changes, 0);
});

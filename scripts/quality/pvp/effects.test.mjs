import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SKILLS, calcStats } from '../../../server/pvp/engineBridge.ts';
import { createSeededRng } from '../../../server/pvp/battleResolver.ts';
import { arena, attack, fighter, turn } from './arena.mjs';

const duel = (a, b = 'douzhi_angyang', rightSpecies = 'huoxintu') =>
  arena([fighter([a], { nickname: '红' })], [fighter([b], { speciesId: rightSpecies })]);
const event = (result, kind, side) => result.events.find((e) => e.kind === kind && e.side === side);
const act = (state, rng = 0.7) => turn(state, attack(), attack(), rng);

test('damage, protection and counterattacks update the appropriate side and spend exactly one PP', () => {
  const state = duel('zhuanao', 'hanmolabi');
  const result = act(state);
  assert.deepEqual(result.order, ['p1', 'p2']);
  assert.equal(event(result, 'skill_use', 'p1').text, '【红】使出了「抓挠」！');
  assert.deepEqual(event(result, 'damage', 'p2'), {
    kind: 'damage', side: 'p2', skillId: 'zhuanao', damage: 43, effectiveness: 1, effectivenessTag: 'normal',
    isCrit: false, hits: 1, petIndex: 0, text: '对【火芯兔】造成 43 点伤害！',
  });
  assert.equal(event(result, 'damage', 'p1').damage, 86);
  assert.equal(event(result, 'damage', 'p1').text, '以牙还牙！反弹 2 倍伤害（86）！');
  assert.equal(state.p2.active.lastTakenDamage, 43);
  assert.equal(state.p2.active.lastTakenCategory, '物理');
  assert.equal(state.p1.party[0].hp, 220);
  assert.equal(state.p2.party[0].hp, 263);
  assert.equal(state.p1.party[0].skillPps.zhuanao, 24);
  const passive = duel('xuqi', 'hanmolabi');
  passive.p2.active.lastTakenDamage = 60;
  passive.p2.active.lastTakenCategory = '物理';
  assert.equal(event(act(passive), 'damage', 'p1').damage, 1);
  const guarded = duel('zhuanao', 'hudun');
  const blocked = event(act(guarded), 'damage', 'p2');
  assert.equal(blocked.damage, 21);
  assert.match(blocked.text, /护盾削减/);
  assert.equal(guarded.p2.active.shield.turnsLeft, 1);
  guarded.p2.party[0].skillIds = ['douzhi_angyang'];
  act(guarded);
  assert.equal(guarded.p2.active.shield, null);
});

test('effect messages distinguish immunity, fourfold, strong, weak, critical and status bonus damage', () => {
  for (const [skill, defender, multiplier, phrase] of [
    ['zhuangji', 'diaodenggui', 0, '攻击无效'],
    ['shami_quan', 'lulu', 4, '超级克制'],
    ['huohua', 'youyalu', 2, '效果拔群'],
    ['huohua', 'huoxintu', 0.5, '效果微弱'],
  ]) {
    const damage = event(act(duel(skill, 'douzhi_angyang', defender)), 'damage', 'p2');
    assert.equal(damage.effectiveness, multiplier);
    assert.ok(damage.text.includes(phrase));
    if (!multiplier) assert.equal(damage.damage, 1);
  }
  const critical = event(act(duel('zhuanao'), 0), 'damage', 'p2');
  assert.equal(critical.isCrit, true);
  assert.match(critical.text, /会心一击/);
  const poison = duel('du_shang_jiadu');
  poison.p2.statuses[0] = 'poison';
  const bonus = event(act(poison), 'damage', 'p2');
  assert.match(bonus.text, /状态连携/);
  assert.ok(bonus.damage > event(act(duel('du_shang_jiadu')), 'damage', 'p2').damage);
});

test('miss, confusion, sleep, stun and thaw keep turn and resource accounting distinct', () => {
  for (const [status, rng, expected] of [
    ['sleep', 0.8, 'sleep'], ['freeze', 0.8, 'freeze'], ['stun', 0.8, 'none'],
    ['paralyze', 0, 'paralyze'], ['delay', 0, 'delay'],
  ]) {
    const state = duel('zhuanao');
    state.p1.statuses[0] = status;
    const result = act(state, rng);
    assert.equal(event(result, 'status_check', 'p1').status, expected);
    assert.equal(state.p1.party[0].skillPps.zhuanao, 25);
    assert.equal(state.p1.statuses[0], expected);
    assert.equal(state.p1.active.statusTurns, status === 'sleep' ? 1 : 0);
  }
  const sleeping = duel('zhuanao');
  sleeping.p1.statuses[0] = 'sleep';
  sleeping.p1.active.statusTurns = 3;
  assert.equal(event(act(sleeping), 'status_clear', 'p1').status, 'sleep');
  assert.equal(sleeping.p1.statuses[0], 'none');
  assert.equal(sleeping.p1.active.statusTurns, 0);
  assert.equal(sleeping.p1.party[0].skillPps.zhuanao, 24);
  const confused = duel('zhuanao');
  confused.p1.statuses[0] = 'confuse';
  confused.p1.party[0].hp = 1;
  const stopped = act(confused, 0.3);
  assert.equal(event(stopped, 'status_check', 'p1').damage, 36);
  assert.match(event(stopped, 'faint', 'p1').text, /体力耗尽/);
  assert.equal(stopped.winnerSide, 'p2');
  assert.equal(confused.p1.statuses[0], 'none');
  const frozen = duel('huohua');
  frozen.p2.statuses[0] = 'freeze';
  assert.match(event(act(frozen), 'status_clear', 'p2').text, /融化/);
  assert.equal(frozen.p2.statuses[0], 'none');
  const missed = duel('judu');
  assert.equal(event(act(missed, 0.999), 'miss', 'p1').skillId, 'judu');
  assert.equal(missed.p2.statuses[0], 'none');
  assert.equal(missed.p1.party[0].skillPps.judu, SKILLS.judu.pp - 1);
});

test('status immunity, draining and healing respect both health caps and bruising', () => {
  const poison = duel('judu');
  const result = act(poison);
  assert.equal(event(result, 'status_apply', 'p2').status, 'poison');
  assert.equal(event(result, 'end_of_turn_status', 'p2').damage, 38);
  assert.equal(poison.p2.party[0].hp, 268);
  const immune = duel('judu', 'douzhi_angyang', 'cilijuxie');
  assert.match(event(act(immune), 'status_check', 'p2').text, /天生免疫/);
  assert.equal(immune.p2.statuses[0], 'none');
  const self = duel('dandan_youshang');
  assert.equal(event(act(self, 0.05), 'status_apply', 'p1').status, 'confuse');
  for (const [status, expected] of [['none', 153], ['bruise', 76]]) {
    const heal = duel('ziwo_fuyuan');
    heal.p1.statuses[0] = status;
    heal.p1.party[0].hp = 18;
    assert.equal(event(act(heal), 'heal', 'p1').heal, expected);
    assert.equal(heal.p1.party[0].hp, 18 + expected);
    const leech = duel('jisheng_zhongzi');
    leech.p1.statuses[0] = status;
    leech.p1.party[0].hp = 100;
    assert.equal(event(act(leech), 'heal', 'p1').heal, status === 'none' ? 38 : 19);
  }
  const full = duel('ziwo_fuyuan');
  assert.match(event(act(full), 'heal', 'p1').text, /已经是满/);
  const drain = duel('xiaoye_xiqu');
  drain.p1.party[0].hp -= 2;
  assert.equal(event(act(drain), 'heal', 'p1').heal, 2);
  assert.equal(drain.p1.party[0].hp, 306);
  const cleansed = duel('xuanbing_jinghua');
  cleansed.p1.statuses[0] = 'poison';
  assert.equal(event(act(cleansed), 'status_clear', 'p1').status, 'poison');
  assert.equal(cleansed.p1.statuses[0], 'none');
});

test('weather, shields, inversion, stages and PP drains are reflected on the next turn', () => {
  for (const [move, description, kind, left] of [
    ['xuqi', '蓄气', 'charge', 2], ['hudun', '护盾', 'guard', 1],
    ['ningshen', '聚气', 'focus', 1], ['sadan_qiyue', '圣盾', 'holy', 2],
  ]) {
    const state = duel(move);
    const shield = event(act(state), 'shield_apply', 'p1');
    assert.ok(shield.text.includes(description));
    assert.equal(state.p1.active.shield.kind, kind);
    assert.equal(state.p1.active.shield.turnsLeft, left);
  }
  const sun = duel('lieri_yanyang');
  assert.ok(event(act(sun), 'weather_change', 'p1'));
  assert.equal(sun.weather, 'sunny');
  assert.equal(event(act(sun), 'weather_change', 'p1'), undefined);
  const inverse = duel('shanggu_xuemai');
  const changes = { atk: -1, def: -2, spatk: 1, spdef: 0, spd: -4 };
  Object.assign(inverse.p1.active.stages, changes);
  assert.match(event(act(inverse), 'stage_change', 'p1').text, /反转/);
  assert.deepEqual(inverse.p1.active.stages, { atk: 1, def: 2, spatk: 1, spdef: 0, spd: 4 });
  assert.equal(event(act(inverse), 'stage_change', 'p1'), undefined);
  const reduce = duel('nani', 'ziwo_fuyuan');
  assert.equal(event(act(reduce), 'stage_change', 'p1').text, '【火芯兔】防御下降1级，【火芯兔】特防下降1级！');
  assert.equal(reduce.p2.active.stages.spdef, -1);
  const drain = duel('longxi');
  drain.p2.party[0].skillIds.push('zhuanao', 'huohua');
  drain.p2.party[0].skillPps.zhuanao = 0;
  assert.match(event(act(drain), 'stage_change', 'p2').text, /剩余次数减少/);
  assert.equal(drain.p2.party[0].skillPps.zhuanao, 0);
  assert.equal(drain.p2.party[0].skillPps.huohua, 19);
});

test('knockouts, exhausted PP and recoil resolve both sides before a win or forced switch', () => {
  const fallen = duel('zhuanao', 'zhuanao');
  fallen.p2.party[0].hp = 1;
  const win = act(fallen);
  assert.equal(win.winnerSide, 'p1');
  assert.equal(win.endReason, 'ko');
  assert.equal(fallen.winnerUserId, 1);
  assert.equal(fallen.p2.party[0].skillPps.zhuanao, 25);
  const bench = arena([fighter()], [fighter(), fighter()]);
  bench.p2.party[0].hp = 1;
  assert.equal(act(bench).ended, false);
  assert.equal(bench.p2.mustSwitch, true);
  const out = duel('zhuanao');
  out.p1.party[0].skillPps.zhuanao = 0;
  const struggle = act(out);
  assert.equal(event(struggle, 'skill_use', 'p1').skillId, '__struggle__');
  assert.equal(out.p1.party[0].skillPps.zhuanao, 0);
  assert.ok(out.p1.party[0].hp < 306);
  const both = duel('fangqi_zhiliao');
  both.p1.party[0].hp = both.p2.party[0].hp = 1;
  const tied = act(both);
  assert.equal(tied.endReason, 'draw');
  assert.equal(tied.winnerSide, null);
  assert.equal(tied.events.filter((x) => x.kind === 'faint').length, 2);
  const faded = duel('douzhi_angyang');
  faded.p1.statuses[0] = 'poison';
  faded.p1.party[0].hp = 1;
  assert.equal(act(faded).winnerSide, 'p2');
  assert.equal(faded.p1.statuses[0], 'none');
  assert.equal(faded.p1.party[0].hp, 0);
});

test('every catalog move produces a bounded deterministic turn when replayed from the same seed', () => {
  for (const skill of Object.values(SKILLS)) {
    const initial = duel(skill.id, 'zhuanao', 'youyalu');
    initial.p1.party[0].hp -= 1;
    const copy = structuredClone(initial);
    const first = act(initial, createSeededRng(42));
    const second = act(copy, createSeededRng(42));
    assert.deepEqual(first, second, skill.id);
    assert.deepEqual(initial, copy, skill.id);
    for (const side of [initial.p1, initial.p2]) {
      const pet = side.party[0];
      assert.ok(Number.isInteger(pet.hp) && pet.hp >= 0 && pet.hp <= calcStats(pet).hp, skill.id);
      assert.ok(Object.values(pet.skillPps).every((pp) => Number.isInteger(pp) && pp >= 0));
      assert.equal(side.pendingAction, null);
    }
    for (const e of first.events) {
      assert.ok(e.text.length > 1 && !e.text.includes('undefined') && !e.text.includes('NaN'), skill.id);
    }
  }
});

test('recovery from stale inputs keeps missing statuses neutral and never drives PP below zero', () => {
  const state = arena([fighter(['zhuanao', 'huohua']), fighter()]);
  state.p1.statuses = [];
  const stale = turn(state, attack(7));
  assert.equal(event(stale, 'skill_use', 'p1').skillId, 'zhuanao');
  assert.equal(state.p1.party[0].skillPps.zhuanao, 24);
  state.p1.party[0].skillPps.zhuanao = 0;
  act(state);
  assert.equal(state.p1.party[0].skillPps.zhuanao, 0);
  const bad = turn(state, { action: 'switch', index: 5 });
  assert.equal(event(bad, 'switch', 'p1'), undefined);
  assert.equal(state.p1.active.activeIndex, 0);
  const changed = turn(state, { action: 'switch', index: 1 });
  assert.equal(event(changed, 'switch', 'p1').petIndex, 1);
  assert.equal(state.p1.active.activeIndex, 1);
});

test('status bounds prevent overhealing and unnecessary stage or status replacements', () => {
  const confused = duel('zhuanao');
  confused.p1.statuses[0] = 'confuse';
  assert.equal(event(act(confused, 0.3), 'status_check', 'p1').damage, 36);
  assert.equal(confused.p1.party[0].hp, 270);
  const unstable = duel('zhuanao');
  unstable.p1.statuses[0] = 'mad';
  assert.equal(event(act(unstable, 0.94), 'miss', 'p1').skillId, 'zhuanao');
  const capped = duel('douzhi_angyang');
  capped.p1.active.stages.atk = capped.p1.active.stages.spatk = 6;
  assert.equal(event(act(capped), 'stage_change', 'p1'), undefined);
  for (const move of ['xiaoye_xiqu', 'jisheng_zhongzi']) {
    const full = duel(move);
    assert.equal(event(act(full), 'heal', 'p1'), undefined);
  }
  const poisoned = duel('judu');
  poisoned.p2.statuses[0] = 'burn';
  const result = act(poisoned);
  assert.equal(event(result, 'status_apply', 'p2'), undefined);
  assert.equal(poisoned.p2.statuses[0], 'burn');
  const dead = duel('zhuanao', 'linghun_ganshe');
  dead.p1.party[0].hp = 1;
  dead.p2.statuses[0] = 'leech';
  assert.equal(act(dead).winnerSide, 'p2');
  assert.equal(dead.p1.party[0].hp, 0);
});

test('the event stream also reports a catalog move configured to hit several times', () => {
  const original = SKILLS.zhuanao;
  try {
    SKILLS.zhuanao = { ...original, multiHit: [2, 2] };
    const hit = event(act(duel('zhuanao')), 'damage', 'p2');
    assert.equal(hit.hits, 2);
    assert.match(hit.text, /连击 2 次/);
  } finally {
    SKILLS.zhuanao = original;
  }
});

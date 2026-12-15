import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStatStage, calcCatchChance, calcDamage, calcEndOfTurnStatus, checkPreActionStatus,
  createDefaultStages, getEffectiveSpeed, getStatStageMult, getWeatherTypeMult,
  resolveTurnOrder, resolveTurnOrderByTurn, shouldAutoHealAfterBattle,
} from '../../../src/engine/core.ts';
import { SKILLS } from '../../../src/data/skills.ts';
import { pet, usingRolls } from './fixtures.mjs';

test('stat stages clamp at six, carry only the applied change and truncate before scaling', () => {
  const stages = createDefaultStages();
  assert.deepEqual(stages, { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 });
  assert.equal(applyStatStage(stages, 'spd', 5), 5);
  assert.equal(applyStatStage(stages, 'spd', 3), 1);
  assert.equal(applyStatStage(stages, 'spd', 1), 0);
  assert.equal(applyStatStage(stages, 'spd', -13), -12);
  assert.equal(applyStatStage(stages, 'atk', 4), 4);
  assert.deepEqual(stages, { atk: 4, def: 0, spatk: 0, spdef: 0, spd: -6 });
  assert.deepEqual([-9, -2.9, -1, 0, 1, 2.8, 9].map(getStatStageMult), [0.25, 0.5, 2 / 3, 1, 1.5, 2, 4]);
});

test('weather affects only the intended elements', () => {
  const effects = {
    clear: {}, sunny: {火: 1.3, 水: 0.8}, rain: {火: 0.8, 水: 1.3}, snow: {冰: 1.25},
    moon: {鬼: 1.25, 恶: 1.25}, sand: {地: 1.2, 钢: 1.2},
  };
  for (const [weather, boosts] of Object.entries(effects)) {
    for (const element of '普斗飞毒地虫鬼钢火水草电超冰龙恶圣') {
      assert.equal(getWeatherTypeMult(weather, element), boosts[element] ?? 1, weather + element);
    }
  }
});

test('speed modifiers compound before flooring and priority outranks speed', () => {
  const deer = pet(), stages = createDefaultStages();
  assert.equal(getEffectiveSpeed(deer, stages), 191);
  assert.equal(getEffectiveSpeed(deer, stages, 'paralyze'), 95);
  assert.equal(getEffectiveSpeed(deer, stages, 'delay'), 124);
  assert.equal(getEffectiveSpeed(deer, { ...stages, spd: 1 }, 'delay', { spdPct: 1 }), 372);
  assert.equal(getEffectiveSpeed(pet('youyalu', 1), { ...stages, spd: -6 }, 'paralyze'), 1);
  for (const values of [
    [99, 0, 1, 1, 'B'], [1, 1, 99, 0, 'A'], [2, 2, 1, 2, 'A'], [1, 2, 2, 2, 'B'],
  ]) {
    const [a, x, b, y, first] = values;
    for (const tie of [true, false]) {
      assert.deepEqual(resolveTurnOrder(a, x, b, y, tie), { first, nextTieToggle: tie, wasTie: false });
    }
    assert.deepEqual(resolveTurnOrderByTurn(a, x, b, y, 1), {first, wasTie: false});
  }
  for (const [turn, first] of [[0, 'A'], [1, 'B'], [2, 'A'], [3.9, 'B'], [-3.8, 'B']]) {
    assert.deepEqual(resolveTurnOrderByTurn(10, 1, 10, 1, turn), {first, wasTie: true});
    assert.deepEqual(resolveTurnOrder(10, 1, 10, 1, first === 'B'), {first, nextTieToggle: first === 'A', wasTie: true});
  }
});

const neutral = {
  damage: 0, effectiveness: 1, immune: false, tag: 'normal', effectivenessLabel: '',
  isCrit: false, isStab: false, hits: 1, shieldBlocked: false, drainHeal: 0, recoilDamage: 0,
};

function hit(move, opts = {}, {
  attacker = pet(), defender = pet('xiaoshun'), weather = 'clear', attack = {}, defense = {}, rolls,
} = {}) {
  const skill = typeof move === 'string' ? SKILLS[move] : move;
  const args = [attacker, defender, skill, weather,
    { ...createDefaultStages(), ...attack }, { ...createDefaultStages(), ...defense }];
  if (rolls) return usingRolls(rolls, rng => calcDamage(...args, { ...opts, rng }));
  return calcDamage(...args, { rng: () => 0.5, ...opts });
}

test('counter distinguishes a physical hit, any damaging hit and a non-damaging move', () => {
  const failure = { ...neutral, damage: 1, note: '对手未造成对应伤害，反击固定造成 1 点伤害！' };
  const success = { ...neutral, damage: 18, tag: 'strong', effectivenessLabel: '双倍反击！',
    note: '以牙还牙！反弹 2 倍伤害（18）！' };
  for (const move of ['fuchou_yizhi', 'hanmolabi']) {
    assert.deepEqual(hit(move, {}, { rolls: [] }), failure);
    assert.deepEqual(hit(move, { lastTakenDamage: 0, lastTakenCategory: '物理' }), failure);
    assert.deepEqual(hit(move, { lastTakenDamage: 9.9, lastTakenCategory: '变化' }), failure);
    assert.deepEqual(hit(move, { lastTakenDamage: 9.9, lastTakenCategory: '物理' }), success);
    assert.deepEqual(hit(move, { lastTakenDamage: 9.9, lastTakenCategory: '特殊' }),
      move === 'fuchou_yizhi' ? success : failure);
  }
});

test('equalization, immunity, half-HP and fixed damage have distinct receipts', () => {
  const pair = (a, b) => ({attacker: { ...pet(), hp: a }, defender: { ...pet('xiaoshun'), hp: b }, rolls: []});
  assert.deepEqual(hit('tongsheng_gongsi', {}, pair(3, 10)),
    { ...neutral, damage: 4, drainHeal: 3, note: '双方体力平分为 6！' });
  assert.deepEqual(hit('tongsheng_gongsi', {}, pair(10, 3)),
    { ...neutral, recoilDamage: 4, note: '双方体力平分为 6！' });
  assert.deepEqual(hit('hudun', {}, pair(1, 1)), neutral);
  assert.deepEqual(hit('shiwan_fute', {}, { defender: pet('zuandishu'), rolls: [] }), {
    ...neutral, damage: 1, effectiveness: 0, immune: true, tag: 'immune',
    effectivenessLabel: '攻击无效（固定 1 伤）', note: '攻击无效！固定造成了 1 点伤害！',
  });
  for (const [hp, damage] of [[1, 1], [9, 4]]) {
    assert.deepEqual(hit('zhicai', {}, pair(5, hp)),
      { ...neutral, damage, isStab: true, effectivenessLabel: '自然制裁（削减半血）' });
  }
  assert.deepEqual(hit({ ...SKILLS.zhicai, category: '变化' }, {}, { attacker: pet('huoxintu'), defender: pet('bobo') }),
    { ...neutral, damage: 127, effectiveness: 2, tag: 'strong', effectivenessLabel: '自然制裁（削减半血）' });
  for (const category of ['变化', '特殊']) {
    assert.deepEqual(hit({ ...SKILLS.linghun_ganshe, category }), {
      ...neutral, damage: 85, effectivenessLabel: '无视防御',
    });
  }
});

test('ordinary damage accounts for attack category, STAB, weather, outfits and the variance draw', t => {
  const regular = { ...neutral, statusBonusTriggered: undefined };
  assert.deepEqual(hit('zhuangji'), { ...regular, damage: 33 });
  assert.deepEqual(hit('zhuangji', { attackerStatus: 'burn' }), { ...regular, damage: 17 });
  assert.deepEqual(hit('xiaoye_xiqu', { attackerStatus: 'burn' }),
    { ...regular, damage: 74, drainHeal: 37, isStab: true });
  assert.equal(hit('huohua', {}, { weather: 'sunny' }).damage, 78);
  assert.equal(hit('zhuangji', { attackerCostume: { atkPct: 1 }, defenderCostume: { defPct: 0.5 } }).damage, 44);
  assert.equal(hit('zhuangji', { forceNoCrit: true }, { rolls: [0] }).damage, 31);
  assert.equal(hit('zhuangji', { forceNoCrit: true }, { rolls: [0.99999] }).damage, 36);
  assert.equal(hit({ ...SKILLS.zhuangji, power: 0 }).damage, 2);
  const args = [pet(), pet('xiaoshun'), SKILLS.zhuangji, 'clear', createDefaultStages(), createDefaultStages()];
  t.mock.method(Math, 'random', () => 0.5);
  assert.deepEqual(calcDamage(...args), { ...regular, damage: 33 });
  usingRolls([0.5, 0], rng => assert.deepEqual(calcDamage(...args, rng), { ...regular, damage: 31 }));
});

test('critical thresholds, charge and blocked stages keep favourable boosts intact', () => {
  for (const [critStage, charge, threshold] of [[0, false, 1 / 16], [1, false, 0.25], [0, true, 0.25]]) {
    const move = { ...SKILLS.zhuangji, critStage };
    const opts = { attackerChargeCrit: charge };
    assert.equal(hit(move, opts, { rolls: [threshold - Number.EPSILON, 0.5] }).damage, 50);
    assert.equal(hit(move, opts, { rolls: [threshold, 0.5] }).damage, 33);
  }
  const charged = { ...SKILLS.zhuangji, critStage: 1 };
  const unfavorable = { attack: {atk: -2}, defense: {def: 2}, rolls: [0.99, 0.5] };
  assert.equal(hit(charged, {}, unfavorable).damage, 9);
  assert.deepEqual(hit(charged, {attackerChargeCrit: true}, unfavorable),
    { ...neutral, damage: 50, isCrit: true, statusBonusTriggered: undefined });
  assert.equal(hit(charged, {attackerChargeCrit: true, forceNoCrit: true}, { ...unfavorable, rolls: [0.5] }).damage, 9);
  assert.equal(hit('zhuangji', {}, { attack: {atk: 2}, defense: {def: -2}, rolls: [0, 0.5] }).damage, 194);
  assert.equal(hit('xiaoye_xiqu', {}, { attack: {spatk: 2}, defense: {spdef: -2} }).damage, 290);
});

test('rain boosts defence for water, bug and steel only', () => {
  for (const [id, clear, rain] of [['bobo', 29, 15], ['wushitanglang', 29, 15],
    ['xiaofatiao_alt', 11, 6], ['shuiyuehu', 27, 14], ['xiaoshun', 33, 33]]) {
    const defender = pet(id);
    assert.equal(hit('zhuangji', {}, {defender}).damage, clear);
    assert.equal(hit('zhuangji', {}, {defender, weather: 'rain'}).damage, rain);
  }
});

test('status combos double power and count special healing only when the right status is active', () => {
  assert.equal(hit('xinghong_baofu', {defenderStatus: 'burn'}).damage, 163);
  assert.deepEqual(hit('xinghong_baofu', {defenderStatus: 'bruise'}), {
    ...neutral, damage: 323, effectiveness: 2, tag: 'strong', effectivenessLabel: '效果拔群',
    statusBonusTriggered: 'bruise', drainHeal: 113,
  });
  const comboWithoutBonusDrain = { ...SKILLS.du_shang_jiadu, drain: 0.5 };
  const baseLeech = hit(comboWithoutBonusDrain, {defenderStatus: 'poison'});
  assert.equal(baseLeech.drainHeal, Math.floor(baseLeech.damage / 2));
  const extra = { ...SKILLS.xinghong_baofu, drain: 0.25 };
  assert.equal(hit(extra, {defenderStatus: 'bruise', attackerStatus: 'bruise'}).drainHeal, 96);
  for (const [move, effect] of [
    ['du_shang_jiadu', 'poison'], ['linghun_zhaohuan', 'mad'], ['zouni', 'bind'],
    ['fuchou_zhiyi', 'bind'], ['lingbing_huan', 'freeze'], ['mabi_dianzhan', 'paralyze'],
  ]) {
    const baseline = hit(move, {}, { defender: pet('bobo') });
    const combo = hit(move, {defenderStatus: effect}, { defender: pet('bobo') });
    assert.ok(combo.damage > baseline.damage, move);
    assert.equal(combo.statusBonusTriggered, effect);
    assert.equal(combo.drainHeal, 0);
  }
});

test('drain is capped by actual HP available in a capture lesson and leaves zero heal at one HP', () => {
  for (const [hp, drainHeal] of [[0, 0], [1, 0], [2, 1], [12, 5], [200, 37]]) {
    assert.deepEqual(hit('xiaoye_xiqu', {protectLastHp: true}, {defender: { ...pet('xiaoshun'), hp }}),
      { ...neutral, damage: 74, drainHeal, statusBonusTriggered: undefined, isStab: true });
  }
  assert.equal(hit('xiaoye_xiqu', {attackerStatus: 'bruise'}).drainHeal, 18);
  assert.equal(hit('zhuangji', {attackerStatus: 'bruise'}).drainHeal, 0);
  assert.equal(hit('xiaoye_xiqu', {attackerStatus: 'bruise', protectLastHp: true},
    {defender: { ...pet('xiaoshun'), hp: 1 }}).drainHeal, 0);
  assert.equal(hit('xiaoye_xiqu', {attackerStatus: 'bruise', protectLastHp: true},
    {defender: { ...pet('xiaoshun'), hp: 2 }}).drainHeal, 1);
});

test('shields cap at 80%, hits round per strike and recoil uses actual damage', () => {
  const move = { ...SKILLS.zhuangji, multiHit: [2, 4] };
  assert.equal(hit(move, {}, { rolls: [0.5, 0, 0.5] }).damage, 66);
  assert.deepEqual(hit(move, { defenderShieldReduce: 0.5 }, { rolls: [0.5, 0.999, 0.5] }), {
    ...neutral, damage: 66, shieldBlocked: true, hits: 4, statusBonusTriggered: undefined,
  });
  assert.equal(hit('zhuangji', { defenderShieldReduce: 1 }).damage, 6);
  assert.equal(hit('zhuangji', { defenderShieldReduce: -1 }).shieldBlocked, false);
  const half = {attacker: { ...pet(), hp: 131 }};
  assert.equal(hit('zhuangji', {}, half).damage, 33);
  assert.equal(hit({ ...SKILLS.zhuangji, fixedDamage: -1 }, {}, half).damage, 33);
  const custom = { ...SKILLS.zhuangji, power: 1, recoil: 0.1 };
  assert.equal(hit(custom, { defenderShieldReduce: 0.8 }).damage, 1);
  assert.equal(hit(custom).recoilDamage, 1);
  assert.deepEqual(hit('fangqi_zhiliao'), { ...neutral, damage: 97, statusBonusTriggered: undefined, recoilDamage: 24 });
  for (const [hp, damage] of [[0, 193], [1, 0], [2, 1], [9, 8], [200, 193]]) {
    assert.equal(hit('shuzui_zhijing', {}, { defender: { ...pet('xiaoshun'), hp } }).damage, damage);
  }
  for (const [hp, damage] of [[270, 77], [262, 77], [131, 108], [0, 138], [-1, 138]]) {
    assert.equal(hit('chonghuang_wange', {}, {attacker: { ...pet(), hp }}).damage, damage);
  }
});

test('turn-end hazards round down and never drain more than the damage inflicted', () => {
  for (const [status, amount, label] of [
    ['burn', 8, '受到烧伤灼痛'], ['poison', 12, '毒素发作'], ['leech', 12, '寄生种子吸取了体力'],
    ['mad', 8, '陷入入魔心魔反噬'], ['bind', 10, '被束缚紧勒受损'],
  ]) {
    for (const [hp, damage] of [[101, amount], [1, 1]]) {
      assert.deepEqual(calcEndOfTurnStatus(hp, status), {
        damage, healOpponent: status === 'leech' ? damage : 0, label,
      });
    }
  }
  assert.deepEqual(calcEndOfTurnStatus(100, 'bruise'), { damage: 0, healOpponent: 0, label: '' });
});

test('pre-action status effects, cure timers and confusion self-damage use the intended draws', t => {
  const act = { canAct: true, clearedStatus: false, selfDamage: 0 };
  const stop = message => ({ ...act, canAct: false, message });
  const clear = message => ({ ...act, clearedStatus: true, message });
  const check = (status, values, elapsed, hp = 105) =>
    usingRolls(values, rng => checkPreActionStatus(status, hp, rng, elapsed));
  assert.deepEqual(check('none', []), act);
  assert.deepEqual(check('stun', []), { ...stop('陷入眩晕跳过本回合，随后恢复了清醒！'), clearedStatus: true });
  assert.deepEqual(check('freeze', [0.279]), clear('挣脱了寒冰，解除冰冻！'));
  assert.deepEqual(check('freeze', [0.28]), stop('被牢牢冰冻住了，无法行动！'));
  const asleep = stop('正在呼呼大睡，无法行动！');
  assert.deepEqual(check('sleep', [], 0), asleep);
  assert.deepEqual(check('sleep', [], 3), clear('揉了揉眼睛，从睡眠中彻底苏醒了！'));
  for (const [elapsed, chance] of [[1, 0.35], [2, 0.6], [undefined, 0.38]]) {
    assert.deepEqual(check('sleep', [chance - 0.001], elapsed), clear('从睡眠中苏醒了！'));
    assert.deepEqual(check('sleep', [chance], elapsed), asleep);
  }
  for (const [status, chance, message] of [
    ['paralyze', 0.25, '全身麻痹，无法出招！'], ['delay', 0.3, '受【拖延】影响，行动延误了！'],
  ]) {
    assert.deepEqual(check(status, [chance - 0.001]), stop(message));
    assert.deepEqual(check(status, [chance]), act);
  }
  assert.deepEqual(check('confuse', [0.249]), clear('晃了晃脑袋，摆脱了混乱！'));
  assert.deepEqual(check('confuse', [0.25, 0.33]), act);
  for (const [hp, selfDamage] of [[1, 1], [105, 12]]) {
    assert.deepEqual(check('confuse', [0.25, 0.329], undefined, hp),
      { ...stop('在混乱中不小心撞伤了自己！'), selfDamage });
  }
  t.mock.method(Math, 'random', () => 0.28);
  assert.deepEqual(checkPreActionStatus('freeze', 100), stop('被牢牢冰冻住了，无法行动！'));
});

test('capture odds use species, health and status, with inclusive floor and ceiling clamps', t => {
  const target = pet('youyalu');
  const baseline = 45 / 255 / 3 * 1.15;
  for (const [statuses, factor] of [
    [['none', undefined], 1], [['burn', 'poison', 'leech', 'paralyze', 'confuse', 'delay', 'bruise'], 1.4],
    [['freeze', 'sleep', 'stun', 'bind', 'mad'], 1.75],
  ]) {
    for (const status of statuses) {
      const result = calcCatchChance(target, 1, {status, rng: () => 0});
      assert.ok(Math.abs(result.chance - baseline * factor) < 1e-12);
      assert.equal(result.caught, true);
      assert.equal(result.shakes, 3);
    }
  }
  const noDraw = {chance: 1, caught: true, shakes: 3};
  for (const [bonus, guaranteed] of [[1, true], [999, false], [1000, false]]) {
    assert.deepEqual(usingRolls([], rng => calcCatchChance(target, bonus, { guaranteed, rng })), noDraw);
  }
  assert.deepEqual(calcCatchChance(target, 998, {rng: () => 0.96}), { chance: 0.96, caught: false, shakes: 3 });
  for (const [roll, caught, shakes] of [
    [0.0599, true, 3], [0.06, false, 3], [0.06 / 0.72, false, 2],
    [0.06 / 0.42, false, 1], [0.06 / 0.43, false, 2],
  ]) {
    assert.deepEqual(calcCatchChance(target, 0, { rng: () => roll }), {chance: 0.06, caught, shakes});
  }
  const low = calcCatchChance({ ...target, hp: 0 }, 2, {maxHp: 100, rng: () => 0.7});
  assert.ok(Math.abs(low.chance - (45 / 255) * (298 / 300) * 2 * 1.15) < 1e-12);
  assert.deepEqual(calcCatchChance({ ...target, hp: 1 }, 2, {maxHp: 100, rng: () => 0.7}), low);
  t.mock.method(Math, 'random', () => 0.5);
  assert.equal(calcCatchChance(target, 1).caught, false);
});

test('auto-heal honours user choice except for defeat, warmup and endurance modes', () => {
  for (const centerSubMode of ['tower', 'king', 'tianji', 'illusion', undefined]) {
    const canRecover = centerSubMode === 'illusion' || !centerSubMode;
    for (const enabled of [false, true]) {
      const base = {enabled, centerSubMode};
      assert.equal(shouldAutoHealAfterBattle({ ...base, outcome: 'lose' }), true);
      for (const outcome of ['win', 'caught', 'escape']) {
        assert.equal(shouldAutoHealAfterBattle({ ...base, outcome }), canRecover && enabled);
        assert.equal(shouldAutoHealAfterBattle({ ...base, outcome, tutorialMode: 'xiaowu' }), true);
      }
    }
  }
});

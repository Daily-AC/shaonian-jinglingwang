import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPECIES } from '../../../server/pvp/engineBridge.ts';
import {
  buildDefaultFairTeam, getLegalSkillPool, isLegalDisplaySpecies, validateFairBuilds, validateRoster,
  validateSubmissionPayload,
} from '../../../server/pvp/roster.ts';

const fair = 'ranked_fair';
const casual = 'casual_free';
const block = (n) => ({ hp: n, atk: n, def: n, spatk: n, spdef: n, spd: n });
const companion = (fields = {}) => ({
  level: 1, speciesId: 'huoxintu', nature: '平常', ivs: block(0), evs: block(0), skillIds: ['zhuanao'], ...fields,
});
const issue = (code, field, message, slotIndex = 0) => ({ code, field, message, slotIndex });
const check = (res, expected, mode = casual) => assert.deepEqual(res, { ok: false, mode, errors: [expected] });
const valid = (result, mode = casual) => {
  assert.equal(result.ok, true);
  assert.equal(result.mode, mode);
  return result.normalizedParty;
};
const casualTeam = (party) => validateRoster(party, casual);
const free = (fields) => valid(casualTeam([companion(fields)]))[0];

test('legal moves include former evolutions but still respect level and family boundaries', () => {
  assert.deepEqual(getLegalSkillPool('unknown', 20), []);
  for (const level of [0, 1, 4.99]) assert.deepEqual(getLegalSkillPool('huoxintu', level), ['zhuanao', 'huomiao']);
  assert.deepEqual(getLegalSkillPool('huoxintu', 5), ['zhuanao', 'huomiao', 'huohua']);
  assert.deepEqual(getLegalSkillPool('huoxintu', 1000),
    ['zhuanao', 'huomiao', 'huohua', 'xuqi', 'lieyan_chongfeng', 'huoyan_youhuo', 'diyu_zhanche']);
  assert.deepEqual(getLegalSkillPool('yanjingtu', 1),
    ['lieyan_chongfeng', 'huoyan_youhuo', 'huohua', 'xuqi', 'zhuanao', 'huomiao']);
  assert.ok(getLegalSkillPool('zhenyagusi', 100).includes('xiewu'));
  for (const [a, b, answer] of [
    ['yanjingtu', 'huoxintu', true], ['huoxintu', 'huobaotu', true], ['zhenyagusi', 'yadi', true],
    ['zhenyagusi', 'yagusi', true], ['zhenyagusi', 'youyalu', false], ['huoxintu', 'youyalu', false],
    ['unknown', 'huoxintu', false], ['huoxintu', 'unknown', false],
  ]) assert.equal(isLegalDisplaySpecies(a, b), answer);
});

test('ranked normalization ignores inventory and level advantages while casual battles keep training', () => {
  const base = companion({
    uid: '  starter  ', speciesId: ' huoxintu ', hp: 1, exp: 231, isShiny: true, nickname: '  火\t兔  ',
    gender: 'F', skillPps: { zhuanao: 0 }, displaySpeciesId: ' huobaotu ',
    charms: ['charm_atk_1', null, 'unknown', 1, '', 'charm_spd_2', 'charm_hp_1'], pearls: 1500, offlineImported: true,
  });
  const common = {
    uid: 'starter', speciesId: 'huoxintu', nickname: '火兔', gender: 'F', isShiny: true,
    nature: '平常', exp: 0, displaySpeciesId: 'huobaotu', evs: block(0),
    skillIds: ['zhuanao'], learnedSkillIds: ['zhuanao'], skillPps: { zhuanao: 25 },
  };
  const simple = valid(casualTeam([base]))[0];
  assert.deepEqual(simple, {
    ...common, level: 1, ivs: block(0), crownGrade: 1, hp: 12,
    charms: ['charm_atk_1', null, null, null, null, 'charm_spd_2'],
  });
  const ranked = valid(validateRoster([base], fair, { isDemoMemory: true, offlineImported: true }), fair)[0];
  assert.deepEqual(ranked, {
    ...common, level: 100, ivs: block(31), crownGrade: 5, hp: 305, charms: Array(6).fill(null),
  });
  simple.evs.hp = 40;
  ranked.skillIds.pop();
  assert.equal(base.evs.hp, 0);
  assert.deepEqual(base.skillIds, ['zhuanao']);
  assert.deepEqual(ranked.learnedSkillIds, ['zhuanao']);
  const fallback = free({ displaySpeciesId: 'youyalu', nickname: '  ', uid: ' ', level: 100 });
  assert.equal(fallback.uid, 'pvp_0_huoxintu');
  assert.equal(fallback.gender, 'M');
  assert.equal(free({ nature: '谨慎' }).nature, '谨慎');
  assert.equal(free({ charms: [['charm_hp_1']] }).charms[0], null);
  assert.equal('displaySpeciesId' in fallback, false);
  assert.equal('nickname' in fallback, false);
  assert.deepEqual(fallback.charms, Array(6).fill(null));
  assert.equal(free({ uid: 'x'.repeat(80) }).uid, 'x'.repeat(64));
  assert.equal('nickname' in free({ nickname: '\u0003' }), false);
  assert.equal(free({ nickname: '🌟'.repeat(20) }).nickname, '🌟'.repeat(7));
});

test('ranked builders use valid default moves and reject out-of-family appearances', () => {
  const defaults = buildDefaultFairTeam();
  assert.ok(defaults.every((entry) => entry.gender === 'M'));
  const actors = valid(validateFairBuilds(defaults), fair);
  assert.deepEqual(actors.map((p) => [p.uid, p.speciesId, p.nature, p.hp, p.level, p.gender, p.isShiny]), [
    ['fair_0_caojingshou', 'caojingshou', '谨慎', 356, 100, 'M', false],
    ['fair_1_yanjingtu', 'yanjingtu', '固执', 398, 100, 'M', false],
    ['fair_2_shuijingxiong', 'shuijingxiong', '大胆', 384, 100, 'M', false],
  ]);
  assert.deepEqual(actors.map((p) => p.skillPps), [
    { xiaoye_xiqu: 25, feiye_kuaidao: 20, tengman_shufu: 15, zhuangji: 25 },
    { huohua: 20, xuqi: 15, zhuanao: 25, huomiao: 25 },
    { zhuanao: 25, shuiqiang: 25, hudun: 10, xuqi: 15 },
  ]);
  assert.deepEqual(actors[0].evs, { ...block(0), spatk: 255, spd: 255 });
  assert.deepEqual(actors[1].evs, { ...block(0), atk: 255, spd: 255 });
  for (const p of actors) {
    assert.equal(p.crownGrade, 5);
    assert.equal(p.exp, 0);
    assert.deepEqual(p.ivs, block(31));
    assert.deepEqual(p.charms, Array(6).fill(null));
    assert.deepEqual(p.learnedSkillIds, p.skillIds);
  }
  const hero = companion({ speciesId: ' huoxintu ', displaySpeciesId: ' huobaotu ', gender: 'F', isShiny: true, nickname: ' 小红 ' });
  const ranked = valid(validateFairBuilds([hero, companion({ displaySpeciesId: 'youyalu' })]), fair);
  assert.equal(ranked[0].displaySpeciesId, 'huobaotu');
  assert.equal(ranked[0].nickname, '小红');
  assert.equal(ranked[0].gender, 'F');
  assert.equal(ranked[0].isShiny, true);
  assert.equal('displaySpeciesId' in ranked[1], false);
  assert.equal('nickname' in ranked[1], false);
  assert.deepEqual(validateSubmissionPayload(fair, { fairBuilds: defaults, party: [] }), validateFairBuilds(defaults));
  const party = [companion({ skillIds: ['diyu_zhanche'] })];
  assert.equal(validateSubmissionPayload(fair, { party, fairBuilds: null }).ok, true);
  assert.equal(validateSubmissionPayload(casual, { party, fairBuilds: defaults }).ok, false);
});

test('invalid slot, breed, mode, level or nature never yields a partial team', () => {
  check(validateRoster([companion()], 'unknown'), issue('INVALID_MODE', 'party', '不支持的对战赛道', -1), fair);
  for (const [fn, mode, label, bad] of [
    [casualTeam, casual, '出战队伍', '数据'], [validateFairBuilds, fair, '公平天梯队伍', '配置'],
  ]) {
    for (const group of [null, {}, [], Array(7).fill(companion())]) {
      check(fn(group), issue('PARTY_SIZE_INVALID', 'party', label + '需要 1~6 只精灵', -1), mode);
    }
    assert.equal(valid(fn(Array(6).fill(companion())), mode).length, 6);
    for (const item of [null, [], true]) {
      check(fn([companion(), item]), issue('PET_NOT_OBJECT', 'party', '第 2 只精灵' + bad + '格式无效', 1), mode);
    }
    for (const speciesId of ['bad', 1, undefined]) {
      check(fn([companion({ speciesId })]), issue('SPECIES_UNKNOWN', 'speciesId', '第 1 只精灵物种不存在'), mode);
    }
    for (const nature of [null, 'fake', ['平常']]) {
      check(fn([companion({ nature })]), issue('NATURE_UNKNOWN', 'nature', '第 1 只精灵的性格无效'), mode);
    }
  }
  for (const level of [0, 101, 11.5, '1']) {
    check(casualTeam([companion({ level })]), issue('LEVEL_OUT_OF_RANGE', 'level', '第 1 只精灵等级须为 1~100 的整数'));
  }
});

test('IV and EV limits apply to each stat and the whole team cannot bypass the EV cap', () => {
  const labels = { hp: '体力', atk: '攻击', def: '防御', spatk: '特攻', spdef: '特防', spd: '速度' };
  for (const [field, label, prefix, limit] of [['ivs', '个体值', 'IV', 31], ['evs', '努力值', 'EV', 255]]) {
    check(casualTeam([companion({ [field]: [] })]), issue('INVALID_' + prefix + 'S', field, '第 1 只精灵的' + label + '数据无效'));
    for (const [key, name] of Object.entries(labels)) {
      for (const value of [-1, limit + 1, 0.1, '0']) {
        const stats = { ...block(0), [key]: value };
        check(casualTeam([companion({ [field]: stats })]),
          issue(prefix + '_OUT_OF_RANGE', field, '第 1 只精灵的' + name + label + '须为 0~' + limit + ' 的整数'));
      }
      const maximum = { ...block(0), [key]: limit };
      assert.deepEqual(free({ [field]: maximum })[field], maximum);
    }
  }
  const legal = { ...block(0), atk: 255, spd: 255 };
  assert.deepEqual(free({ evs: legal }).evs, legal);
  const over = { ...legal, hp: 1 };
  for (const [fn, mode] of [[casualTeam, casual], [validateFairBuilds, fair]]) {
    check(fn([companion({ evs: over })]), issue('EV_TOTAL_EXCEEDED', 'evs', '第 1 只精灵努力值总和为 511，不能超过 510'), mode);
  }
});

test('species-specific move counts, duplicates and level requirements are enforced', () => {
  for (const skillIds of [[], 'zhuanao', Array(5).fill('zhuanao')]) {
    check(casualTeam([companion({ skillIds })]), issue('SKILL_COUNT_INVALID', 'skillIds', '第 1 只精灵需要携带 1~4 个招式'));
  }
  for (const skillIds of [[true], ['unknown'], [['zhuanao']]]) {
    check(casualTeam([companion({ skillIds })]), issue('SKILL_UNKNOWN', 'skillIds', '第 1 只精灵包含未知招式'));
  }
  check(casualTeam([companion({ skillIds: ['zhuanao', 'zhuanao'] })]),
    issue('SKILL_DUPLICATE', 'skillIds', '第 1 只精灵不能重复携带「抓挠」'));
  check(casualTeam([companion({ skillIds: ['huohua'], level: 4 })]),
    issue('SKILL_ILLEGAL_FOR_SPECIES', 'skillIds', '第 1 只精灵无法在当前等级学会「火花」'));
  assert.deepEqual(free({ skillIds: ['huohua'], level: 5 }).skillPps, { huohua: 20 });
  assert.equal(validateFairBuilds([companion({ skillIds: ['bad'] })]).ok, false);
  assert.equal(validateFairBuilds([companion({ skillIds: ['zhuangji'] })]).ok, false);
});

test('a partially available catalog still gives a legal default team or a clear empty skill pool', () => {
  const previous = { ...SPECIES };
  try {
    delete SPECIES.caojingshou;
    SPECIES.yanjingtu = { ...previous.yanjingtu, recommendedNature: 'missing' };
    SPECIES.shuijingxiong = {
      ...previous.shuijingxiong, recommendedNature: 'missing',
      baseStats: { ...previous.shuijingxiong.baseStats, atk: 1, spatk: 120 },
    };
    const defaults = buildDefaultFairTeam();
    assert.deepEqual(defaults.map(({ speciesId, nature }) => [speciesId, nature]),
      [['yanjingtu', '固执'], ['shuijingxiong', '谨慎']]);
    SPECIES.huoxintu = { ...previous.huoxintu, learnset: [{ level: 9, skillId: 'huohua' }] };
    assert.deepEqual(getLegalSkillPool('huoxintu', 1), ['huohua']);
    SPECIES.huoxintu = {
      ...previous.huoxintu,
      learnset: [{ level: 20, skillId: 'huohua' }, { level: 1, skillId: 'zhuanao' }],
    };
    assert.deepEqual(getLegalSkillPool('huoxintu', 1), ['zhuanao']);
    SPECIES.huoxintu = { ...previous.huoxintu, learnset: [{ level: 1, skillId: 'unknown' }] };
    assert.deepEqual(getLegalSkillPool('huoxintu', 5), []);
    delete SPECIES.huoweitu;
    assert.ok(!getLegalSkillPool('huobaotu', 1).includes('zhuanao'));
  } finally {
    Object.assign(SPECIES, previous);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS } from '../../../src/data/world.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { parseRewardToastText as parse } from '../../../src/engine/rewardParser.ts';

function expected(kind, label, amount, rarity) {
  return { kind, label, amount, ...(rarity ? { rarity } : {}) };
}

test('warnings, non-reward statuses and empty text never announce a prize', () => {
  for (const raw of [undefined, null, '', ' ', '普通精灵球 ×3', '领取成功', '获得【未知精灵】']) {
    assert.equal(parse(raw), null);
  }
  const blocked =
    '失败 不足 已领过 明天再来 请先 无法 上限 满员 满了 还没 未达 取消 网络 保存 同步 已删除 已放生 已替换 已切换 已关闭 已开启 已隐藏 已显示 已设置';
  for (const status of blocked.split(' ')) assert.equal(parse('获得 50 珍珠，' + status), null, status);
});

test('mail, goals, purchases and bonus copy request a celebration only when a reward can be identified', () => {
  const actions =
    '已领取 一键领取 领取成功 领取完成 签到成功 共获 获赠 获得 收获 领养 兑换成功 抽中 恭喜 解锁 到手 送你 赠予 答对 全部完成 达成 收下 购买成功';
  for (const action of actions.split(' ')) {
    const full = action + ' 1珍珠';
    assert.deepEqual(
      parse(' ' + full + ' '),
      {
        title: action === '领养' ? '迎来新伙伴！' : '恭喜获得！',
        subtitle: full,
        entries: [expected('pearls', '珍珠', 1, 'normal')],
        ctaLabel: '开心收下！',
      },
      action,
    );
  }
});

test('counts accept grouping marks, measure words and quantity-first or amount-last spelling', () => {
  const content = '收获了 ＋ 5,000 颗珍珠、4 枚比尔邮票、＋9 张活动重置券、+ 1,200 点经验、＋ 2,300 点努力值';
  assert.deepEqual(parse(content)?.entries, [
    expected('pearls', '珍珠', 5000, 'rare'),
    expected('stamps', '比尔邮票', 4, 'normal'),
    expected('vouchers', '活动重置券', 9, 'rare'),
    expected('exp', '精灵经验', 1200),
    expected('ev', '努力值', 2300),
  ]);
  for (const sign of ['+', '＋', '×', 'x', 'X']) {
    assert.deepEqual(
      parse('已领取 珍珠' + sign + '4,999、邮票 ' + sign + ' 5、重置券' + sign + ' 1,111')?.entries,
      [
        expected('pearls', '珍珠', 4999, 'normal'),
        expected('stamps', '比尔邮票', 5, 'rare'),
        expected('vouchers', '活动重置券', 1111, 'rare'),
      ],
    );
  }
  assert.deepEqual(parse('获得1,000,000珍珠、3张邮票、1,234重置券、+1经验、＋1努力值').entries, [
    expected('pearls', '珍珠', 1000000, 'rare'),
    expected('stamps', '比尔邮票', 3, 'normal'),
    expected('vouchers', '活动重置券', 1234, 'rare'),
    expected('exp', '精灵经验', 1),
    expected('ev', '努力值', 1),
  ]);
  assert.deepEqual(parse('获得珍珠 + 1，比尔邮票×9,000，活动重置券+5').entries, [
    expected('pearls', '珍珠', 1, 'normal'),
    expected('stamps', '比尔邮票', 9000, 'rare'),
    expected('vouchers', '活动重置券', 5, 'rare'),
  ]);
  assert.equal(parse('获得 0珍珠，0邮票，0重置券，+0经验，+0努力值'), null);
  assert.equal(parse('获得 20点经验，50点努力值'), null);
});

test('item aliases preserve price rarity, quantities and longer names without adding a second ordinary ball', () => {
  const aliases = [
    ['普通球', 'ball_normal'],
    ['高级球', 'ball_great'],
    ['超级球', 'ball_ultra'],
    ['大师球', 'ball_master', 'legend'],
    ['精灵球', 'ball_normal'],
    ['初级回复药', 'potion_small'],
    ['中级回复药', 'potion_mid'],
    ['高级回复药', 'potion_high'],
    ['恢复药', 'potion_small'],
    ['回复药', 'potion_small'],
    ['升级大餐', 'dish_levelup', 'rare'],
    ['还原卡', 'restore_card', 'rare'],
    ['白银蛋', 'egg_silver', 'rare'],
    ['黄金蛋', 'egg_gold', 'legend'],
    ['品质胶囊', 'quality_capsule', 'legend'],
    ['超进化晶核', 'mega_core', 'legend'],
    ['大甜甜圈', 'donut_large', 'rare'],
    ['高级精灵球', 'ball_great'],
    ['超级精灵球', 'ball_ultra'],
    ['高级恢复药', 'potion_high'],
  ];
  for (const [name, itemId, rarity = 'normal'] of aliases) {
    for (const label of ['【' + name + '】 × 13', '＋ 13 个「' + name + '」', name + 'X13']) {
      assert.deepEqual(
        parse('兑换成功 ' + label)?.entries,
        [
          {
            kind: 'item',
            itemId,
            label: ITEMS[itemId].name,
            amount: '×13',
            rarity,
          },
        ],
        label,
      );
    }
  }
  assert.deepEqual(parse('获得 4 张还原卡，精灵还原卡x8').entries, [
    { kind: 'item', itemId: 'restore_card', label: '精灵还原卡', amount: '×8', rarity: 'rare' },
  ]);
  assert.equal(parse('全部完成，获得「普通精灵球」').entries[0].amount, '×1');
  assert.equal(parse('赠予回复药×0').entries[0].amount, '×1');
  assert.equal(parse('赠予高级精灵球 以及 高级精灵球').entries.length, 1);
});

test('a temporarily missing item definition still gives a readable tile, with rarity threshold inclusive at 2000', () => {
  const item = ITEMS.potion_mid;
  try {
    delete ITEMS.potion_mid;
    assert.deepEqual(parse('获得中级回复药').entries, [
      { kind: 'item', itemId: 'potion_mid', label: '中级回复药', amount: '×1', rarity: 'normal' },
    ]);
    ITEMS.potion_mid = { ...item, pricePearls: 2000 };
    assert.equal(parse('获得中级回复药').entries[0].rarity, 'rare');
  } finally {
    ITEMS.potion_mid = item;
  }
});

test('a bracketed partner is distinct from an item; shiny variants and repeat names are handled independently', () => {
  const actor = {
    kind: 'sprite',
    speciesId: 'huoxintu',
    label: '火芯兔',
    isShiny: false,
    badge: '新伙伴',
    rarity: 'rare',
  };
  assert.deepEqual(parse('领养了【火芯兔】和「火芯兔」'), {
    title: '迎来新伙伴！',
    subtitle: '领养了【火芯兔】和「火芯兔」',
    entries: [actor],
    ctaLabel: '开心收下！',
  });
  for (const prefix of ['异色', '闪光', '5品', '五品', '传说', '黄金', '普通']) {
    const shiny = ['异色', '闪光', '5品', '五品'].includes(prefix);
    const special = ['异色', '闪光'].includes(prefix);
    const legend = special || prefix === '传说' || prefix === '黄金';
    assert.deepEqual(parse('获得' + prefix + '「火芯兔」').entries, [
      {
        ...actor,
        isShiny: shiny,
        badge: special ? '异色' : '新伙伴',
        rarity: legend ? 'legend' : 'rare',
      },
    ]);
  }
  for (const prefix of ['新伙伴', '加入', '迎回', '领养'])
    assert.equal(parse('恭喜' + prefix + '【火芯兔】').title, '迎来新伙伴！');
  assert.deepEqual(parse('获得「火芯兔」和【幼芽鹿】').entries, [
    actor,
    { ...actor, speciesId: 'youyalu', label: '幼芽鹿' },
  ]);
  assert.equal(parse('恭喜 火芯兔'), null);
});

test('the toast retains display order and stops at six entries', () => {
  const raw = '收获 1珍珠、2邮票、3重置券、+4经验、+5努力值、普通精灵球和【火芯兔】';
  assert.deepEqual(
    parse(raw).entries.map((entry) => entry.kind),
    ['pearls', 'stamps', 'vouchers', 'exp', 'ev', 'item'],
  );
});

test('a newly loaded catalog skips missing species records and preserves punctuation in item names', async () => {
  const id = 'test_prize',
    name = '奇迹(果)+';
  const previous = Object.getOwnPropertyDescriptor(SPECIES, id);
  const before = Object.getOwnPropertyDescriptor(ITEMS, id);
  try {
    SPECIES[id] = { ...SPECIES.bobo, id: '', name: '无编号伙伴' };
    ITEMS[id] = { ...ITEMS.iv_stone, id, name };
    const { parseRewardToastText } = await import('../../../src/engine/rewardParser.ts?local-catalog');
    assert.equal(parseRewardToastText('领取成功【无编号伙伴】'), null);
    assert.deepEqual(parseRewardToastText('领取成功「奇迹(果)+」×6').entries, [
      {
        kind: 'item',
        itemId: id,
        label: name,
        amount: '×6',
        rarity: 'rare',
      },
    ]);
  } finally {
    if (previous) Object.defineProperty(SPECIES, id, previous);
    else delete SPECIES[id];
    if (before) Object.defineProperty(ITEMS, id, before);
    else delete ITEMS[id];
  }
});

test('a plus sign next to a multi-digit amount must not consume the leading digit', () => {
  assert.deepEqual(parse('签到成功+125珍珠，+37张邮票，+8,002张重置券').entries, [
    expected('pearls', '珍珠', 125, 'normal'),
    expected('stamps', '比尔邮票', 37, 'rare'),
    expected('vouchers', '活动重置券', 8002, 'rare'),
  ]);
  assert.deepEqual(parse('到手 重置券 +12').entries, [expected('vouchers', '活动重置券', 12, 'rare')]);
});

test('specific item names take precedence over short aliases and a missing definition does not activate a shorthand', async () => {
  const raw = '已领取普通精灵球、努力值重置药剂、高级球';
  assert.deepEqual(
    parse(raw).entries.map((x) => x.itemId),
    ['ev_reset_tonic', 'ball_normal', 'ball_great'],
  );
  const master = ITEMS.ball_master;
  const missing = 'missing_catalog_entry',
    collision = 'collision_catalog_entry';
  try {
    delete ITEMS.ball_master;
    SPECIES[missing] = undefined;
    SPECIES[collision] = { ...SPECIES.huoxintu, id: collision, name: '普通精灵球' };
    const { parseRewardToastText: partial } = await import(
      '../../../src/engine/rewardParser.ts?partial-catalog'
    );
    assert.equal(partial('已领取大师球'), null);
    assert.deepEqual(
      partial('已领取【普通精灵球】以及【火芯兔】').entries.map((x) => x.kind),
      ['item', 'sprite'],
    );
  } finally {
    ITEMS.ball_master = master;
    delete SPECIES[missing];
    delete SPECIES[collision];
  }
});

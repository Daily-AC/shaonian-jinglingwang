import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasBall, trailHint, TRAILS } from '../../../src/features/lantern/trail.ts';

test('unlocked invitations agree with the street, habitat and level advertised to collectors', () => {
  const groups = [
    [0, '风铃街', 'route11', '11 号公路', [['baibaicao', 4], ['haqicao', 4], ['akuyao', 5]]],
    [0, '风铃街', 'shanbei', '扇贝镇', [['haidanwan', 7], ['youshuiyi', 8]]],
    [1, '流萤桥', 'lanxing', '蓝星镇', [['linglingmie', 12], ['xiaojiejie', 13]]],
    [1, '流萤桥', 'route11', '11 号公路', [['feiyinu', 5]]],
    [1, '流萤桥', 'qijie', '七节镇', [['xiaolingtong', 17]]],
    [2, '摘星台', 'qijie', '七节镇', [['qijiaochong', 18], ['wasiqiu', 19], ['dukuoyu', 17]]],
    [2, '摘星台', 'chunlei', '春雷市', [['dianmiemie', 23]]],
  ];
  assert.equal(TRAILS.length, 13);
  assert.equal(new Set(TRAILS.map((r) => r.clue)).size, 13);
  for (const [street, scene, map, destination, guests] of groups) {
    const listed = TRAILS.filter((r) => r.street === street && r.map === map);
    assert.deepEqual(listed.map((r) => [r.speciesId, r.level]), guests);
    for (const guest of listed) {
      assert.match(guest.clue, /[\u4e00-\u9fff]+。$/u);
      assert.equal(trailHint(guest.speciesId), '庄园召唤阵，或点亮' + scene + '后到' + destination + '赴约。');
    }
  }
  for (const id of ['mianmianqiu', '', 'toString']) assert.equal(trailHint(id), null);
});

test('a trip needs at least one ball, even if there are other items in the bag', () => {
  for (const items of [{}, { potion: 5 }, { ball_normal: 0 }, { ball_master: -1 }, { balloon: 3 }, { not_ball: 8 }]) {
    assert.equal(hasBall({ items }), false);
  }
  assert.equal(hasBall({ items: { ball_normal: 1 } }), true);
  assert.equal(hasBall({ items: { ball_normal: 0, potion: 2, ball_master: 1 } }), true);
});

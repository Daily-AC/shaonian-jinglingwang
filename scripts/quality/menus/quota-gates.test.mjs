import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all } from '../dom.mjs';
import {
  SummonCircleModal, HotSpringSignModal, Hunt3TierModal, EvAllocatorModal, ConstellationModal,
} from '../../../src/components/V3DailyModals.tsx';
import { button, findButton, fresh, game, norm, quota, text } from './kit.mjs';
import { settle } from './actions.mjs';
import { readyQuota } from './quota.mjs';

for (const [Panel, key, action] of [
  [SummonCircleModal, 'summon_free', /^缔结契约/],
  [HotSpringSignModal, 'hotspring', /^进入温泉/],
  [Hunt3TierModal, 'hunt_feast', /^享受大餐$/],
  [EvAllocatorModal, 'ev_wheel', /^转修炼轮盘/],
  [ConstellationModal, 'constellation', /^激活星辰/],
]) {
  test(key + ' protects resources through sync, retry, denial and exhausted free plays', async t => {
    const b = game(t, fresh());
    const patch = b.open(Panel, { quota:quota('loading'), onEnterHotSpring:b.action('enter') });
    const contract = key === 'summon_free';
    assert.ok(button(contract ? action : /读取次数中/).disabled);
    patch({ quota:quota('offline', { refresh:b.action('retry') }) });
    assert.ok(button(contract ? action : '请先点重试').disabled);
    await settle('重试');
    assert.deepEqual(b.events, [['retry']]);
    const consume = t.mock.fn(async () => null);
    patch({ quota:readyQuota({ [key]:1 }, { consume }) });
    // The hunt's play button comes after its identically titled tab.
    const play = all('button').filter(el => action.test(norm(el.textContent))).at(-1);
    assert.equal(play.disabled, false);
    const before = structuredClone(b.save);
    await act(async () => { play.click(); });
    assert.deepEqual(consume.mock.calls.map(c => c.arguments), [[key,1]]);
    assert.match(b.toasts.at(-1), /次数不足/);
    assert.deepEqual(b.save, before);
    assert.deepEqual(b.events, [['retry']]);
    patch({ quota:readyQuota({ [key]:0 }, { consume }) });
    if (contract) {
      assert.ok(!findButton(action));
      assert.match(text(), /免费召唤次数已用完/);
    } else if (key === 'constellation') {
      assert.ok(findButton('激活星辰（400 珍珠）'));
    } else {
      assert.ok(button(/次数已用完/).disabled);
    }
    assert.equal(consume.mock.callCount(), 1);
    assert.equal(b.transport.mock.callCount(), 0);
  });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EvWheelModal, IvUpgradeModal, NatureModal } from '../../../src/components/HomeWorkshopModal.tsx';
import { HotSpringSignModal } from '../../../src/components/V3DailyModals.tsx';
import { button, fresh, game } from '../menus/kit.mjs';
import { settle } from '../menus/actions.mjs';
import { readyQuota } from '../menus/quota.mjs';

for (const [Panel, key, counter] of [
  [EvWheelModal, 'ev_wheel'],
  [IvUpgradeModal, 'iv_upgrade', 'ivAttemptsLeft'],
  [NatureModal, 'nature_roll', 'natureAttemptsLeft'],
  [HotSpringSignModal, 'hotspring'],
]) {
  test(key + ': batch vouchers honor per-play prices, busy status and confirmed balances', async t => {
    const b = game(t, fresh());
    const spend = t.mock.fn(async () => null);
    const api = readyQuota({ [key]:0 }, { useVoucherBatch:spend, onQuotaHit:b.action('blocked') });
    const activity = api.state.activities[key];
    Object.assign(activity, { allowVoucher:true, voucherCost:2 });
    api.state.voucherBalance = 21;
    const before = structuredClone(b.save);
    const patch = b.open(Panel, { quota:api, onEnterHotSpring:b.action('enter') });

    assert.equal(button(/^×50 连刷/).ariaDisabled, 'true');
    await settle(/^×50 连刷/);
    assert.equal(b.events[0][1].reason, 'insufficient_vouchers');
    assert.match(b.toasts.at(-1), /50 次要 100 张.*还差 79 张/);
    assert.equal(spend.mock.callCount(), 0);
    patch({ quota:{ ...api, busyActivity:key } });
    assert.ok(button(/^×10 连刷/).disabled);
    await settle(/^×10 连刷/);
    assert.equal(spend.mock.callCount(), 0);

    patch({ quota:api });
    await settle(/^×1 加次/);
    assert.deepEqual(b.save, before);
    assert.equal(b.toasts.length, 1);
    spend.mock.mockImplementation(async () => ({
      ok:true, activityKey:key, grantedPlays:10, vouchersSpent:20, voucherBalance:1,
      activity:{ ...activity, remaining:10, voucherUsed:20 },
    }));
    await settle(/^×10 连刷/);
    assert.deepEqual(spend.mock.calls.map(c => c.arguments), [[key,1],[key,10]]);
    assert.match(b.toasts.at(-1), /消耗 20 张.*补充 \+10 次.*剩余重置券 1 张/);
    if (counter) assert.equal(b.save.daily[counter], 10);
    assert.equal(b.save.pearls, before.pearls);
    assert.deepEqual(b.save.items, before.items);
    assert.equal(b.transport.mock.callCount(), 0);
  });
}

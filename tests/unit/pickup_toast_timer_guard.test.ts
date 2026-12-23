/**
 * Feedback #115 防御性容错单元测试：
 * 拾取飘条（showPickupToast）与解锁横幅（showUnlockBanner）定时器调度保护与点击关闭容错。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  clearTransientNoticeTimer,
  dismissTransientNotice,
  showTransientNotice,
  type TransientNoticeTimerHost,
  type TransientNoticeTimerRef,
} from '../../src/utils/transientNoticeTimer.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

interface ScheduledTask {
  id: number;
  runAt: number;
  callback: () => void;
  cancelled: boolean;
}

function createFakeTimerHost() {
  let now = 0;
  let nextId = 1;
  const tasks = new Map<number, ScheduledTask>();
  const clearedIds: number[] = [];
  const scheduledOrder: number[] = [];

  const timers: TransientNoticeTimerHost<number> = {
    setTimeout(callback: () => void, ms: number): number {
      const id = nextId++;
      tasks.set(id, { id, runAt: now + ms, callback, cancelled: false });
      scheduledOrder.push(id);
      return id;
    },
    clearTimeout(handle: number): void {
      clearedIds.push(handle);
      const task = tasks.get(handle);
      if (task) {
        task.cancelled = true;
        tasks.delete(handle);
      }
    },
  };

  function advanceBy(ms: number): void {
    const target = now + ms;
    while (true) {
      let nextTask: ScheduledTask | null = null;
      for (const task of tasks.values()) {
        if (task.cancelled) continue;
        if (task.runAt <= target && (!nextTask || task.runAt < nextTask.runAt)) {
          nextTask = task;
        }
      }
      if (!nextTask) break;
      now = nextTask.runAt;
      tasks.delete(nextTask.id);
      nextTask.callback();
    }
    now = target;
  }

  return { timers, tasks, clearedIds, scheduledOrder, advanceBy };
}

describe('Feedback #115 — 拾取飘条与解锁横幅定时清除容错', () => {
  test('audio.playSfx 同步抛错时，定时器先于音效注册且仍按设定时长自动清空', () => {
    const clock = createFakeTimerHost();
    const timerRef: TransientNoticeTimerRef<number> = { current: null };
    const events: string[] = [];
    let currentPickup: { id: number; itemName: string } | null = null;
    let caughtSfxError: unknown = null;

    const trackedTimers: TransientNoticeTimerHost<number> = {
      setTimeout(cb, ms) {
        events.push(`setTimeout:${ms}`);
        return clock.timers.setTimeout(cb, ms);
      },
      clearTimeout(handle) {
        events.push(`clearTimeout:${handle}`);
        clock.timers.clearTimeout(handle);
      },
    };

    assert.doesNotThrow(() => {
      showTransientNotice({
        timerRef,
        value: { id: 1, itemName: '红心温泉蛋' },
        durationMs: 2600,
        setValue: (next) => {
          currentPickup = next;
          events.push(next ? `setValue:${next.itemName}` : 'setValue:null');
        },
        playSfx: () => {
          events.push('playSfx');
          throw new Error('AudioContext suspended');
        },
        onSfxError: (err) => {
          caughtSfxError = err;
        },
        timers: trackedTimers,
      });
    });

    assert.deepEqual(currentPickup, { id: 1, itemName: '红心温泉蛋' });
    assert.ok(caughtSfxError instanceof Error);
    assert.equal(caughtSfxError.message, 'AudioContext suspended');
    assert.ok(timerRef.current !== null);
    assert.deepEqual(events, ['setValue:红心温泉蛋', 'setTimeout:2600', 'playSfx']);

    clock.advanceBy(2599);
    assert.deepEqual(currentPickup, { id: 1, itemName: '红心温泉蛋' });

    clock.advanceBy(1);
    assert.equal(currentPickup, null);
    assert.equal(timerRef.current, null);
  });

  test('unlockBanner 在 playSfx 同步抛错时也能正常自动清空', () => {
    const clock = createFakeTimerHost();
    const bannerTimerRef: TransientNoticeTimerRef<number> = { current: null };
    let banner: string | null = null;

    assert.doesNotThrow(() => {
      showTransientNotice({
        timerRef: bannerTimerRef,
        value: '荣誉特权晋升至 VIP 2！',
        durationMs: 3000,
        setValue: (next) => {
          banner = next;
        },
        playSfx: () => {
          throw new DOMException('NotAllowedError');
        },
        timers: clock.timers,
      });
    });

    assert.equal(banner, '荣誉特权晋升至 VIP 2！');
    clock.advanceBy(2999);
    assert.equal(banner, '荣誉特权晋升至 VIP 2！');
    clock.advanceBy(1);
    assert.equal(banner, null);
    assert.equal(bannerTimerRef.current, null);
  });

  test('连续快速触发多次时，旧定时器被正确取消且不会提前抹掉新消息', () => {
    const clock = createFakeTimerHost();
    const timerRef: TransientNoticeTimerRef<number> = { current: null };
    let currentPickup: { id: number; itemName: string } | null = null;

    showTransientNotice({
      timerRef,
      value: { id: 1, itemName: '高级球' },
      durationMs: 2600,
      setValue: (next) => {
        currentPickup = next;
      },
      timers: clock.timers,
    });
    const firstHandle = timerRef.current;
    assert.ok(firstHandle !== null);

    clock.advanceBy(1500);

    showTransientNotice({
      timerRef,
      value: { id: 2, itemName: '活力药水' },
      durationMs: 2600,
      setValue: (next) => {
        currentPickup = next;
      },
      timers: clock.timers,
    });
    const secondHandle = timerRef.current;
    assert.ok(secondHandle !== null && secondHandle !== firstHandle);
    assert.deepEqual(clock.clearedIds, [firstHandle]);
    assert.deepEqual(currentPickup, { id: 2, itemName: '活力药水' });

    // 第一条原本会在 t=2600 到期（再过 1100ms），但此时第二条必须仍然显示
    clock.advanceBy(1100);
    assert.deepEqual(currentPickup, { id: 2, itemName: '活力药水' });

    // 第二条在 t=4100（再过 1500ms）按时清空
    clock.advanceBy(1499);
    assert.deepEqual(currentPickup, { id: 2, itemName: '活力药水' });
    clock.advanceBy(1);
    assert.equal(currentPickup, null);
    assert.equal(timerRef.current, null);
  });

  test('即使底层定时器宿主误触发已替换的旧回调，也不会抹掉新消息', () => {
    let nextId = 1;
    const rawCallbacks = new Map<number, () => void>();
    const leakyTimers: TransientNoticeTimerHost<number> = {
      setTimeout(cb) {
        const id = nextId++;
        rawCallbacks.set(id, cb);
        return id;
      },
      clearTimeout() {
        // 模拟极端环境 clearTimeout 未能阻止已入队回调
      },
    };

    const timerRef: TransientNoticeTimerRef<number> = { current: null };
    let value: string | null = null;

    showTransientNotice({
      timerRef,
      value: '第一条',
      durationMs: 2600,
      setValue: (next) => {
        value = next;
      },
      timers: leakyTimers,
    });
    const firstId = timerRef.current!;

    showTransientNotice({
      timerRef,
      value: '第二条',
      durationMs: 2600,
      setValue: (next) => {
        value = next;
      },
      timers: leakyTimers,
    });
    const secondId = timerRef.current!;

    rawCallbacks.get(firstId)?.();
    assert.equal(value, '第二条');
    assert.equal(timerRef.current, secondId);

    rawCallbacks.get(secondId)?.();
    assert.equal(value, null);
    assert.equal(timerRef.current, null);
  });

  test('手动点击关闭立即清空状态并取消挂起的定时器，不影响后续新提示', () => {
    const clock = createFakeTimerHost();
    const timerRef: TransientNoticeTimerRef<number> = { current: null };
    const setHistory: Array<string | null> = [];
    let current: string | null = null;
    const setValue = (next: string | null) => {
      current = next;
      setHistory.push(next);
    };

    showTransientNotice({
      timerRef,
      value: '红心温泉蛋',
      durationMs: 2600,
      setValue,
      timers: clock.timers,
    });
    const firstHandle = timerRef.current!;
    assert.equal(current, '红心温泉蛋');

    clock.advanceBy(400);
    dismissTransientNotice(timerRef, setValue, clock.timers);
    assert.equal(current, null);
    assert.equal(timerRef.current, null);
    assert.deepEqual(clock.clearedIds, [firstHandle]);
    assert.equal(clock.tasks.size, 0);

    // 原定时点经过后不再出现多余的 setValue(null)
    clock.advanceBy(3000);
    assert.deepEqual(setHistory, ['红心温泉蛋', null]);

    // 关闭后再次弹出新提示，完整持续 2600ms
    showTransientNotice({
      timerRef,
      value: '珍珠礼盒',
      durationMs: 2600,
      setValue,
      timers: clock.timers,
    });
    assert.equal(current, '珍珠礼盒');
    clock.advanceBy(2600);
    assert.equal(current, null);
  });

  test('组件卸载清理安全取消挂起定时器且对空引用幂等', () => {
    const clock = createFakeTimerHost();
    const timerRef: TransientNoticeTimerRef<number> = { current: null };
    let current: string | null = null;

    showTransientNotice({
      timerRef,
      value: '解锁新地区',
      durationMs: 2600,
      setValue: (next) => {
        current = next;
      },
      timers: clock.timers,
    });
    const pendingHandle = timerRef.current!;

    clearTransientNoticeTimer(timerRef, clock.timers);
    assert.equal(timerRef.current, null);
    assert.deepEqual(clock.clearedIds, [pendingHandle]);

    // 重复清理安全无副作用
    clearTransientNoticeTimer(timerRef, clock.timers);
    assert.deepEqual(clock.clearedIds, [pendingHandle]);

    clock.advanceBy(5000);
    assert.equal(current, '解锁新地区');
  });

  test('源码接线守卫：App、FlashChrome 与 game.css 保持定时保护、点击关闭与指针隔离', () => {
    const appTsx = readRepoFile('src/App.tsx');
    assert.match(appTsx, /const showPickupToast = useCallback\([\s\S]*?showTransientNotice\(/);
    assert.match(appTsx, /const showUnlockBanner = useCallback\([\s\S]*?showTransientNotice\(/);
    assert.match(appTsx, /clearTransientNoticeTimer\(pickupTimerRef\)/);
    assert.match(appTsx, /clearTransientNoticeTimer\(bannerTimerRef\)/);
    assert.match(appTsx, /onDismiss=\{dismissPickupToast\}/);
    assert.match(appTsx, /sn-unlock-banner--dismissible[\s\S]*?dismissUnlockBanner\(\)/);

    const flashChrome = readRepoFile('src/components/FlashChrome.tsx');
    assert.match(flashChrome, /onDismiss\?: \(\) => void/);
    assert.match(flashChrome, /onDismiss \? ' sn-pickup-toast--dismissible' : ''/);

    const gameCss = readRepoFile('src/styles/game.css');
    const wrapBlock = gameCss.match(/\.sn-unlock-banner-wrap\s*\{[^}]*\}/)?.[0] ?? '';
    assert.match(wrapBlock, /pointer-events:\s*none;/);
    const pickupBaseBlock = gameCss.match(/\.sn-pickup-toast\s*\{[^}]*\}/)?.[0] ?? '';
    assert.match(pickupBaseBlock, /pointer-events:\s*none;/);
    const pickupDismissBlock = gameCss.match(/\.sn-pickup-toast--dismissible\s*\{[^}]*\}/)?.[0] ?? '';
    assert.match(pickupDismissBlock, /pointer-events:\s*auto;/);
    const bannerDismissBlock = gameCss.match(/\.sn-unlock-banner--dismissible\s*\{[^}]*\}/)?.[0] ?? '';
    assert.match(bannerDismissBlock, /pointer-events:\s*auto;/);
  });
});

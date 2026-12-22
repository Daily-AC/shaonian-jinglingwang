/**
 * 反馈单 #113 — 战斗技能栏触屏长按查看技能描述与克制说明自动化测试
 *
 * 覆盖：
 * 1. 触屏短按正常释放技能，且不因合成 mouseenter/focus 残留浮层
 * 2. 触屏长按 >= 阈值弹出 tooltip、松手保持可见、并拦截后续 click（含超长按住后松手）
 * 3. 长按后浏览器未派发 click 时，下次短按仍可正常放招
 * 4. 按住期间微抖不误取消、明显滑动 / pointercancel / 多指触控取消长按，屏蔽 contextmenu
 * 5. PC 桌面端鼠标 hover/leave、键盘 focus/blur 与鼠标点击放招零回归
 * 6. 状态切换（dismiss）与卸载（dispose）彻底清理计时器与浮层状态
 * 7. PVE (BattleV2) / PVP (PvpBattleV2) / 经典回退 (BattleHudDeck) 与样式契约接线核验
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createSkillTooltipController,
  DEFAULT_SKILL_LONG_PRESS_MS,
  DEFAULT_SKILL_LONG_PRESS_MOVE_PX,
  type SkillTooltipState,
} from '../../src/utils/skillLongPress.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function createFakeClock() {
  let current = 1_000;
  let nextId = 1;
  const timers = new Map<number, { fireAt: number; fn: () => void }>();

  return {
    now: () => current,
    setTimer: (fn: () => void, ms: number): number => {
      const id = nextId++;
      timers.set(id, { fireAt: current + ms, fn });
      return id;
    },
    clearTimer: (handle: unknown): void => {
      timers.delete(handle as number);
    },
    pendingCount: () => timers.size,
    advance: (ms: number): void => {
      const target = current + ms;
      while (true) {
        let earliestId: number | null = null;
        let earliestAt = Infinity;
        for (const [id, entry] of timers.entries()) {
          if (entry.fireAt <= target && entry.fireAt < earliestAt) {
            earliestAt = entry.fireAt;
            earliestId = id;
          }
        }
        if (earliestId === null) break;
        const entry = timers.get(earliestId)!;
        timers.delete(earliestId);
        current = entry.fireAt;
        entry.fn();
      }
      current = target;
    },
  };
}

describe('Feedback #113 — 战斗技能栏触屏长按 tooltip 状态机', () => {
  test('触屏短按 (< 阈值) 正常释放技能且不弹出或残留 tooltip', () => {
    const clock = createFakeClock();
    const states: SkillTooltipState<string>[] = [];
    const ctrl = createSkillTooltipController<string>({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: (s) => states.push(s),
    });

    assert.equal(
      ctrl.handlePointerDown('huohua', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 120, clientY: 600 }),
      true,
    );
    assert.equal(clock.pendingCount(), 1);

    clock.advance(120);
    ctrl.handlePointerUp({ pointerId: 1, pointerType: 'touch' });
    assert.equal(clock.pendingCount(), 0);
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });

    // Mobile browsers often emit synthetic mouseenter + focus before click; both must be ignored
    assert.equal(ctrl.handleMouseEnter('huohua'), false);
    ctrl.handleFocus('huohua');
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });

    // Short tap must NOT be suppressed so the skill fires normally
    assert.equal(ctrl.consumeSuppressedClick('huohua'), false);
    assert.equal(states.length, 0);
  });

  test('触屏长按 >= 阈值弹出 tooltip，松手保持可见并拦截后续 click（含超长按住后松手）', () => {
    const clock = createFakeClock();
    const opened: string[] = [];
    const ctrl = createSkillTooltipController<string>({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onLongPressOpen: (key) => opened.push(key),
    });

    ctrl.handlePointerDown('huohua', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 600 });
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS - 1);
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });

    clock.advance(1);
    assert.deepEqual(ctrl.getState(), { activeKey: 'huohua', source: 'touch' });
    assert.deepEqual(opened, ['huohua']);

    // Hold finger for 3 full seconds while reading (> default suppressClickWindowMs), then release
    clock.advance(3_000);
    ctrl.handlePointerUp({ pointerId: 1, pointerType: 'touch' });

    // Tooltip remains visible after finger lift
    assert.deepEqual(ctrl.getState(), { activeKey: 'huohua', source: 'touch' });

    // Synthesized click right after pointerup MUST be suppressed (no accidental cast!)
    clock.advance(20);
    assert.equal(ctrl.consumeSuppressedClick('huohua'), true);
    // Consuming once resets suppression; tooltip stays visible until dismissed
    assert.equal(ctrl.consumeSuppressedClick('huohua'), false);
    assert.deepEqual(ctrl.getState(), { activeKey: 'huohua', source: 'touch' });

    // Dismissing (e.g. tapping blank space outside) closes tooltip cleanly
    ctrl.dismiss();
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });
  });

  test('长按后若浏览器未派发 click，用户随后的短按仍可正常放招', () => {
    const clock = createFakeClock();
    const ctrl = createSkillTooltipController<string>({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    ctrl.handlePointerDown('huohua', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 600 });
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS);
    ctrl.handlePointerUp({ pointerId: 1, pointerType: 'touch' });
    assert.deepEqual(ctrl.getState(), { activeKey: 'huohua', source: 'touch' });

    // Simulate browser NOT firing click after long-press, then user short-taps 200ms later to cast
    clock.advance(200);
    ctrl.handlePointerDown('huohua', { pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 600 });
    clock.advance(80);
    ctrl.handlePointerUp({ pointerId: 2, pointerType: 'touch' });

    assert.equal(ctrl.consumeSuppressedClick('huohua'), false);
  });

  test('按住期间微抖不误取消，明显滑动 / pointercancel / 多指触控取消长按，屏蔽 contextmenu', () => {
    const clock = createFakeClock();
    const ctrl = createSkillTooltipController<string>({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    // 1. Small finger jitter (<= threshold) keeps long-press alive
    ctrl.handlePointerDown('sk1', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 200, clientY: 500 });
    ctrl.handlePointerMove({ pointerId: 1, pointerType: 'touch', clientX: 206, clientY: 505 });
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS);
    assert.deepEqual(ctrl.getState(), { activeKey: 'sk1', source: 'touch' });
    ctrl.handlePointerUp({ pointerId: 1, pointerType: 'touch' });
    ctrl.dismiss();

    // 2. Slide beyond movement threshold cancels long-press timer
    ctrl.handlePointerDown('sk2', { pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 200, clientY: 500 });
    ctrl.handlePointerMove({
      pointerId: 2,
      pointerType: 'touch',
      clientX: 200 + DEFAULT_SKILL_LONG_PRESS_MOVE_PX + 3,
      clientY: 500,
    });
    assert.equal(clock.pendingCount(), 0);
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS * 2);
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });

    // 3. pointercancel cancels long-press timer
    ctrl.handlePointerDown('sk3', { pointerId: 3, pointerType: 'touch', isPrimary: true, clientX: 200, clientY: 500 });
    clock.advance(150);
    ctrl.handlePointerCancel({ pointerId: 3, pointerType: 'touch' });
    assert.equal(clock.pendingCount(), 0);
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS * 2);
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });

    // 4. Secondary finger cancels pending long-press
    ctrl.handlePointerDown('sk4', { pointerId: 4, pointerType: 'touch', isPrimary: true, clientX: 200, clientY: 500 });
    ctrl.handlePointerDown('sk4', { pointerId: 5, pointerType: 'touch', isPrimary: false, clientX: 260, clientY: 500 });
    assert.equal(clock.pendingCount(), 0);
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS * 2);
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });

    // 5. contextmenu is always prevented on skill slots
    let prevented = false;
    ctrl.handleContextMenu({
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
  });

  test('PC 鼠标 hover/leave、键盘 focus/blur 与鼠标点击放招零回归', () => {
    const clock = createFakeClock();
    const ctrl = createSkillTooltipController<string>({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    // Mouse hover opens tooltip and signals caller to play hover SFX
    assert.equal(ctrl.handleMouseEnter('sk1'), true);
    assert.deepEqual(ctrl.getState(), { activeKey: 'sk1', source: 'hover' });

    // Mouse pointerdown held longer than long-press threshold does NOT start touch timer or block click
    assert.equal(
      ctrl.handlePointerDown('sk1', { pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 300, clientY: 640 }),
      false,
    );
    assert.equal(clock.pendingCount(), 0);
    clock.advance(1_000);
    ctrl.handlePointerUp({ pointerId: 1, pointerType: 'mouse' });
    assert.equal(ctrl.consumeSuppressedClick('sk1'), false);

    // Mouse leave closes tooltip
    ctrl.handleMouseLeave('sk1');
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });

    // Keyboard focus / blur works cleanly
    ctrl.handleFocus('sk2');
    assert.deepEqual(ctrl.getState(), { activeKey: 'sk2', source: 'focus' });
    ctrl.handleBlur('sk2');
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });
  });

  test('状态切换 (dismiss) 与组件卸载 (dispose) 彻底清理计时器且无后续回调泄漏', () => {
    const clock = createFakeClock();
    const changes: SkillTooltipState<string>[] = [];
    const opened: string[] = [];
    const ctrl = createSkillTooltipController<string>({
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: (s) => changes.push(s),
      onLongPressOpen: (k) => opened.push(k),
    });

    // Dismiss mid-hold cancels pending timer
    ctrl.handlePointerDown('sk1', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 600 });
    assert.equal(clock.pendingCount(), 1);
    ctrl.dismiss();
    assert.equal(clock.pendingCount(), 0);
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS * 2);
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });
    assert.equal(opened.length, 0);

    // Open tooltip on sk1, then touch sk2 -> sk1 immediately closes
    ctrl.handlePointerDown('sk1', { pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 600 });
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS);
    ctrl.handlePointerUp({ pointerId: 2, pointerType: 'touch' });
    assert.deepEqual(ctrl.getState(), { activeKey: 'sk1', source: 'touch' });

    ctrl.handlePointerDown('sk2', { pointerId: 3, pointerType: 'touch', isPrimary: true, clientX: 300, clientY: 600 });
    assert.deepEqual(ctrl.getState(), { activeKey: null, source: null });
    assert.equal(clock.pendingCount(), 1);

    // Dispose (unmount) while timer is pending cancels timer and emits no further updates
    const countBeforeDispose = changes.length;
    ctrl.dispose();
    assert.equal(clock.pendingCount(), 0);
    clock.advance(DEFAULT_SKILL_LONG_PRESS_MS * 2);
    assert.equal(changes.length, countBeforeDispose);
    assert.equal(opened.length, 1);
  });

  test('PVE (BattleV2) / PVP (PvpBattleV2) / 经典回退 (BattleHudDeck) 与样式防误触契约完整接线', () => {
    const battleV2 = fs.readFileSync(path.join(ROOT, 'src/v2/battle/BattleV2.tsx'), 'utf8');
    const pvpV2 = fs.readFileSync(path.join(ROOT, 'src/features/pvp/PvpBattleV2.tsx'), 'utf8');
    const classicDeck = fs.readFileSync(path.join(ROOT, 'src/components/battle/BattleHudDeck.tsx'), 'utf8');
    const battleV2Css = fs.readFileSync(path.join(ROOT, 'src/v2/battle/BattleV2.css'), 'utf8');
    const classicCss = fs.readFileSync(path.join(ROOT, 'src/styles/battle-slice.css'), 'utf8');

    for (const [name, src] of [
      ['BattleV2.tsx', battleV2],
      ['PvpBattleV2.tsx', pvpV2],
      ['BattleHudDeck.tsx', classicDeck],
    ] as const) {
      assert.ok(src.includes('useSkillLongPressTooltip'), `${name} 必须接入共享 useSkillLongPressTooltip`);
      assert.ok(src.includes('getWrapProps('), `${name} 技能格容器必须绑定 getWrapProps`);
      assert.ok(src.includes('getButtonProps('), `${name} 技能按钮必须绑定 getButtonProps`);
    }

    assert.ok(battleV2Css.includes('-webkit-touch-callout: none'), 'BattleV2.css 必须屏蔽移动端长按系统菜单');
    assert.ok(battleV2Css.includes('user-select: none'), 'BattleV2.css 必须屏蔽移动端长按文字选中');
    assert.ok(
      /\.v2-bat-skill-btn:disabled\s*\{[^}]*pointer-events:\s*none/.test(battleV2Css),
      'BattleV2.css 禁用技能按钮应透传 pointer 事件给外层容器以便长按/悬停查看描述',
    );
    assert.ok(classicCss.includes('-webkit-touch-callout: none'), 'battle-slice.css 必须屏蔽移动端长按系统菜单');
    assert.ok(
      /\.battle-hd-skill-card:disabled\s*\{[^}]*pointer-events:\s*none/.test(classicCss),
      'battle-slice.css 禁用技能按钮应透传 pointer 事件给外层容器',
    );
  });
});

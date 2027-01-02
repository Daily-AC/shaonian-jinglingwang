import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { useLayoutEffect, useState } from 'react';
import { act, all, click, h, key, label, mount, one, unmount } from '../dom.mjs';
import { HomeHud } from '../../../src/components/HomeHud.tsx';
import { ActivitiesHubModal } from '../../../src/components/V3DailyModals.tsx';
import { ACTIVITY_HALL_TABS } from '../../../src/components/scenes/ActivityHallBar.tsx';
import { SPECIES } from '../../../src/data/sprites.ts';
import { DREAM_SPACE_POOL, TUTORIAL_STEPS, WEATHER_HALL_SPECIES } from '../../../src/data/world.ts';
import { audio } from '../../../src/engine/audio.ts';
import { button, choose, demo, findButton, game, tick } from './kit.mjs';

function stageProps(step) {
  const def = TUTORIAL_STEPS[step];
  return {
    tutorialStep: step,
    currentTutDef: def,
    unlockedSet: new Set(def.unlocks),
    activeQuest: { targetMap: def.targetMap, objective: '继续冒险' },
  };
}

function mountHud(t, patch = {}) {
  const calls = [];
  t.mock.method(audio, 'playSfx', () => {});
  const update = mount(HomeHud, {
    mapId: 'home',
    mapName: '我的小屋',
    mapSubtitle: '0001 源深镇',
    playerName: '七字超长测试名',
    avatarSrc: './assets/v2/onboarding/trainer_boy_v2.png',
    trainerId: '76000523',
    pearls: 16680000,
    badgeCount: 16,
    stamina: 100,
    maxStamina: 100,
    trainerCp: 128000,
    calendar: '趣丸历 214年',
    eventText: '',
    goBubbleText: '出发',
    spotlight: false,
    blocked: false,
    ...stageProps(6),
    guidesSkipped: false,
    dialogueOpen: false,
    hideMode: 0,
    onlineHereCount: 3,
    authUser: true,
    mpConnected: true,
    syncStatus: 'synced',
    muted: false,
    isFullscreen: false,
    activityScore: 50,
    hasClaimableActivityChest: false,
    claimableGoals: 0,
    unreadMailCount: 0,
    hasDailySummonReady: false,
    quwanTimesUnread: false,
    isFreshBadge: () => false,
    openLockedOrModal: (_gate, invoke) => invoke(),
    onOpenModal: modal => calls.push(modal),
    onTravelToMap: map => calls.push({ map }),
    onGoQuest: () => calls.push('go'),
    onShowToast: () => {},
    onCycleHideMode: () => {},
    onRetrySync: () => {},
    onToggleMute: () => {},
    onToggleFullscreen: () => {},
    onOpenWorldChat: () => {},
    ...patch,
  });
  return { update, calls };
}

test('HomeHud unifies 活动大厅 naming across wild, town, home quick bar and home toolbox with zero title attributes', async t => {
  const { update, calls } = mountHud(t, { mapId: 'route11', mapName: '11 号公路' });

  for (const [mapId, mapName] of [['route11', '11 号公路'], ['shanbei', '扇贝镇'], ['home', '我的小屋']]) {
    update({ mapId, mapName, ...stageProps(6) });
    assert.equal(all('[title]').length, 0, `${mapId} must have zero native HTML title attributes`);
    const quickBtn = label('活动大厅', one('.home-hd-quick'));
    assert.equal(quickBtn.dataset.quickWide, 'true');
    assert.equal(quickBtn.textContent.trim(), '活动大厅');
    await click(quickBtn);
    assert.deepEqual(calls.pop(), { kind: 'activities_hub', initialTab: 'meicaolu' });
  }

  // Toolbox also uses unified 活动大厅 naming (never 精彩活动) and zero title attributes.
  await click(label('小屋百宝箱'));
  assert.equal(all('[title]').length, 0);
  const toolBtn = one('[data-home-shortcut="events"]');
  assert.equal(toolBtn.ariaLabel, '活动大厅');
  assert.equal(toolBtn.textContent.trim(), '活动大厅');
  assert.equal(findButton('精彩活动'), undefined);
  await click(toolBtn);
  assert.deepEqual(calls.pop(), { kind: 'activities_hub', initialTab: 'meicaolu' });

  // FTUE steps 0..5 must never expose 活动大厅 prematurely.
  for (let step = 0; step < 6; step++) {
    for (const mapId of ['home', 'route11']) {
      update({ mapId, ...stageProps(step) });
      assert.equal(findButton('活动大厅'), undefined, `step ${step} on ${mapId} must not expose 活动大厅`);
    }
  }
  unmount();
});

test('ActivitiesHub exposes all 6 sub-activities directly for 1-click switching with zero secondary switcher and zero title attributes', async t => {
  const b = game(t);
  b.open(ActivitiesHubModal, {
    now: Date.UTC(2026, 11, 31, 8, 0, 0),
    onVisitDream: b.action('visit_dream'),
    onOpenTour: b.action('open_tour'),
  });

  const expectedOrder = [
    ['meicaolu', '美草鹿传说'],
    ['dream', '幻梦空间'],
    ['dragon', '七星神龙'],
    ['king_road', '精灵王之路'],
    ['flip', '经验翻翻乐'],
    ['weather', '绝版气象馆'],
  ];
  assert.deepEqual(
    ACTIVITY_HALL_TABS.map(item => [item.id, item.title]),
    expectedOrder,
  );
  for (const item of ACTIVITY_HALL_TABS) {
    assert.ok(existsSync('public/' + item.art.replace(/^\.\//, '')), `missing art ${item.art}`);
  }

  // Immediately upon opening, all 6 tabs are visible & clickable with no 切换活动 drawer button.
  assert.equal(findButton('切换活动'), undefined);
  assert.ok(one('[data-activity-hall-nav="true"]'));
  assert.equal(all('[data-activity-tab]').length, 6);
  assert.equal(button('美草鹿传说').getAttribute('aria-pressed'), 'true');
  assert.equal(all('[title]').length, 0);

  // Switch 1-click to every single sub-activity and verify state, title-free DOM, and 6-tab bar persistence.
  for (const [id, title] of [...expectedOrder.slice(1), expectedOrder[0]]) {
    await choose(title);
    assert.equal(findButton('切换活动'), undefined, `${id} must not render legacy 切换活动 drawer button`);
    assert.equal(all('[data-activity-tab]').length, 6, `${id} must display all 6 activity tabs`);
    const active = one(`[data-activity-tab="${id}"]`);
    assert.equal(active.getAttribute('aria-pressed'), 'true');
    assert.equal(all('[data-activity-tab][aria-pressed="true"]').length, 1);
    assert.equal(one('[data-modal="activities_hub"]').getAttribute('aria-label'), title);
    assert.equal(all('[title]').length, 0, `${id} must have zero native HTML title attributes`);
  }

  b.close();
});

test('all 206 Pokedex obtainTip references to 活动大厅 align 100% with real Activity Hall tab titles', () => {
  const validTitles = new Set(ACTIVITY_HALL_TABS.map(item => item.title));
  const allSpecies = Object.values(SPECIES);
  assert.ok(allSpecies.length >= 200);

  let checkedRefs = 0;
  for (const sp of allSpecies) {
    const tip = sp.obtainTip || '';
    for (const match of tip.matchAll(/活动大厅「([^」]+)」/g)) {
      checkedRefs += 1;
      assert.ok(
        validTitles.has(match[1]),
        `Species ${sp.id} (${sp.name}) references unknown activity hall tab「${match[1]}」in obtainTip: ${tip}`,
      );
    }
  }
  assert.ok(checkedRefs >= 25, `expected >= 25 activity hall obtainTip references, got ${checkedRefs}`);

  for (const id of WEATHER_HALL_SPECIES) {
    assert.ok(
      SPECIES[id]?.obtainTip.includes('活动大厅「绝版气象馆」'),
      `WEATHER_HALL_SPECIES ${id} obtainTip must reference 活动大厅「绝版气象馆」`,
    );
  }
  assert.ok(SPECIES.meicaolu.obtainTip.includes('活动大厅「美草鹿传说」'));
  assert.ok(SPECIES.xiannvlong.obtainTip.includes('活动大厅「七星神龙」'));
  for (const id of DREAM_SPACE_POOL) {
    assert.ok(
      SPECIES[id]?.obtainTip.includes('幻梦空间'),
      `DREAM_SPACE_POOL ${id} obtainTip must reference 幻梦空间`,
    );
  }
});

test('ActivityHallBar.css guards :hover inside @media (hover: hover) and never darkens active [aria-pressed="true"] tabs', () => {
  const css = readFileSync('src/components/scenes/ActivityHallBar.css', 'utf8');
  const stripComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  // Extract every @media (hover: hover) { ... } block by brace matching.
  const hoverBlocks = [];
  let remainder = '';
  let idx = 0;
  while (idx < stripComments.length) {
    const start = stripComments.indexOf('@media (hover: hover)', idx);
    if (start < 0) {
      remainder += stripComments.slice(idx);
      break;
    }
    remainder += stripComments.slice(idx, start);
    const open = stripComments.indexOf('{', start);
    assert.ok(open > start, 'malformed @media (hover: hover) block');
    let depth = 0;
    let end = open;
    for (; end < stripComments.length; end += 1) {
      if (stripComments[end] === '{') depth += 1;
      else if (stripComments[end] === '}') {
        depth -= 1;
        if (depth === 0) { end += 1; break; }
      }
    }
    hoverBlocks.push(stripComments.slice(open + 1, end - 1));
    idx = end;
  }

  assert.ok(hoverBlocks.length >= 1, 'ActivityHallBar.css must wrap :hover rules inside @media (hover: hover)');
  assert.equal(/:hover\b/.test(remainder), false, 'found bare :hover selector outside @media (hover: hover)');

  const hoverCss = hoverBlocks.join('\n');
  assert.ok(
    hoverCss.includes('.act-hall-nav .act-hall-tab:enabled:not([aria-pressed="true"]):hover'),
    'inactive tab hover selector must exclude [aria-pressed="true"]',
  );
  // Active tab hover must never override background or color.
  const activeHoverMatch = hoverCss.match(/\.act-hall-nav\s+\.act-hall-tab\[aria-pressed="true"\][^{]*\{([^}]*)\}/);
  if (activeHoverMatch) {
    assert.equal(/\b(background|color)\b/.test(activeHoverMatch[1]), false, 'active tab hover must not override background or color');
  }
  assert.ok(
    stripComments.includes('.act-hall-nav .act-hall-tab[aria-pressed="true"]'),
    'active tab rule must style [aria-pressed="true"]',
  );
  assert.ok(
    stripComments.includes('#fffbe2') && stripComments.includes('#4a1e04'),
    'active tab rule must keep gold gradient (#fffbe2) and dark brown ink (#4a1e04)',
  );
});

test('ActivityHallBar tab switching plays a single cardSnap SFX (no duplicate click+cardSnap)', async t => {
  const b = game(t);
  b.open(ActivitiesHubModal, {
    now: Date.UTC(2026, 11, 31, 8, 0, 0),
    onVisitDream: b.action('visit_dream'),
    onOpenTour: b.action('open_tour'),
  });
  b.effects.length = 0;

  // Clicking the already-active tab plays no sound.
  await choose('美草鹿传说');
  assert.deepEqual(b.effects, []);

  // Switching to another tab plays exactly one cardSnap sound (never click + cardSnap).
  await choose('绝版气象馆');
  assert.deepEqual(b.effects, ['cardSnap']);

  b.effects.length = 0;
  await choose('精灵王之路');
  assert.deepEqual(b.effects, ['cardSnap']);

  b.close();
});

test('W3ActivityHubView restores focus to external opener after tab switches via back button or double ESC, without interfering with battle/dialog handoff', async t => {
  t.mock.method(audio, 'playSfx', () => {});
  const snapshot = demo();

  function HubHost({ closeMode = 'hud' }) {
    const [mode, setMode] = useState('hud');
    // Match real browser `inert` behavior in JSDOM: when the HUD container turns inert on commit
    // (after render, before child useEffect/useV2FocusTrap), focused descendants blur to <body>.
    useLayoutEffect(() => {
      if (mode !== 'hud' && document.activeElement instanceof HTMLElement && document.activeElement.closest('[inert]')) {
        document.activeElement.blur();
      }
    }, [mode]);
    return h('div', null,
      h('div', { className: 'v2-ow-live', inert: mode !== 'hud' },
        h('button', {
          type: 'button',
          'aria-label': '活动大厅',
          onClick: () => setMode('hub'),
        }, '活动大厅'),
      ),
      mode === 'hub' && h(ActivitiesHubModal, {
        save: snapshot,
        now: Date.UTC(2026, 11, 31, 8, 0, 0),
        onUpdateSave: () => {},
        onToast: () => {},
        onClose: () => setMode(closeMode),
      }),
      mode === 'battle' && h('div', { className: 'v2-bat-root' },
        h('button', { type: 'button', 'aria-label': '战斗技能' }, '技能'),
      ),
      mode === 'dialog' && h('div', { role: 'dialog', 'aria-label': '世界地图' },
        h('button', { type: 'button', 'aria-label': '关闭地图' }, '关闭'),
      ),
    );
  }

  // Case 1: Open -> switch 2 tabs -> click .sc-back -> focus restores to 活动大厅 opener.
  const update = mount(HubHost, { closeMode: 'hud' });
  const trigger1 = label('活动大厅');
  act(() => { trigger1.focus(); });
  await click(trigger1);
  await choose('七星神龙');
  await choose('绝版气象馆');
  await click('.sc-back');
  await tick();
  assert.equal(document.activeElement, trigger1, 'focus must return to opener after tab switches + .sc-back');

  // Case 2: Open -> switch tab -> press Escape -> focus restores to 活动大厅 opener.
  act(() => { trigger1.focus(); });
  await click(trigger1);
  await choose('精灵王之路');
  key('Escape');
  await tick();
  assert.equal(document.activeElement, trigger1, 'focus must return to opener after tab switch + Escape');

  // Case 3: Open -> switch to 绝版气象馆 -> open rules drawer -> Escape twice -> focus restores to opener.
  act(() => { trigger1.focus(); });
  await click(trigger1);
  await choose('绝版气象馆');
  await click('.wo-sky');
  assert.ok(one('.sc-paper'), 'rules drawer should open');
  key('Escape');
  assert.equal(all('.sc-paper').length, 0, 'first Escape closes only rules drawer');
  assert.ok(one('[data-modal="activities_hub"]'), 'Activity Hall stays open after first Escape');
  key('Escape');
  await tick();
  assert.equal(all('[data-modal="activities_hub"]').length, 0, 'second Escape closes Activity Hall');
  assert.equal(document.activeElement, trigger1, 'focus must return to opener after drawer + double Escape');

  // Case 4: Transitioning from Activity Hall to battle must NOT pull focus back to HUD trigger.
  update({ closeMode: 'battle' });
  act(() => { trigger1.focus(); });
  await click(trigger1);
  await choose('绝版气象馆');
  await click('.sc-back');
  await tick();
  assert.notEqual(document.activeElement, trigger1, 'battle transition must not restore focus to HUD opener');

  // Case 5: Transitioning from Activity Hall to another dialog must NOT pull focus back to HUD trigger.
  unmount();
  mount(HubHost, { closeMode: 'dialog' });
  const trigger2 = label('活动大厅');
  act(() => { trigger2.focus(); });
  await click(trigger2);
  await choose('幻梦空间');
  await click('.sc-back');
  await tick();
  assert.notEqual(document.activeElement, trigger2, 'dialog handoff must not restore focus to HUD opener');

  unmount();
});

test('v0.8.2 New Year Nianshou coexists cleanly inside HomeHud and ActivityHallBar with layered ESC & post-holiday auto-hide', async t => {
  // 1. HomeHud coexistence: eligible shows 年兽 in toolbox & world menu alongside unified 活动大厅 with 0 title attrs.
  const { update, calls } = mountHud(t, { mapId: 'home', mapName: '我的小屋', newYearNianshouEligible: true });
  assert.equal(all('[title]').length, 0);
  assert.ok(label('活动大厅', one('.home-hd-quick')));
  await click(label('小屋百宝箱'));
  assert.equal(all('[title]').length, 0);
  assert.equal(one('[data-home-shortcut="events"]').textContent.trim(), '活动大厅');
  const nyTool = one('[data-home-shortcut="newyear_nianshou"]');
  assert.ok(nyTool.textContent.includes('年兽'));
  await click(nyTool);
  assert.deepEqual(calls.pop(), { kind: 'newyear_nianshou' });

  // When not eligible (claimed or outside holiday window), 年兽 entry disappears cleanly.
  update({ mapId: 'home', mapName: '我的小屋', newYearNianshouEligible: false });
  await click(label('小屋百宝箱'));
  assert.equal(document.querySelector('[data-home-shortcut="newyear_nianshou"]'), null);
  assert.ok(one('[data-home-shortcut="events"]'));
  unmount();

  // 2. ActivityHallBar coexistence: visible across all 6 tabs when eligible, cleanly hidden when undefined.
  const b = game(t);
  let nyClicks = 0;
  b.open(ActivitiesHubModal, {
    now: Date.UTC(2027, 0, 2, 2, 0, 0),
    onVisitDream: b.action('visit_dream'),
    onOpenTour: b.action('open_tour'),
    onOpenNewYearModal: () => { nyClicks += 1; },
  });
  for (const [, title] of [
    ['meicaolu', '美草鹿传说'],
    ['dream', '幻梦空间'],
    ['dragon', '七星神龙'],
    ['king_road', '精灵王之路'],
    ['flip', '经验翻翻乐'],
    ['weather', '绝版气象馆'],
  ]) {
    await choose(title);
    assert.equal(one('[data-activity-hall-nav="true"]').getAttribute('data-has-festival'), 'true');
    const nyBtn = one('[data-testid="hub-ny27-btn"]');
    assert.equal(all('[title]').length, 0);
    await click(nyBtn);
  }
  assert.equal(nyClicks, 6, 'hub-ny27-btn must trigger onOpenNewYearModal on every activity tab');
  b.close();

  // Outside holiday window / claimed: no festival flag or ny27 button rendered.
  b.open(ActivitiesHubModal, {
    now: Date.UTC(2027, 0, 15, 2, 0, 0),
    onVisitDream: b.action('visit_dream'),
    onOpenTour: b.action('open_tour'),
  });
  assert.equal(one('[data-activity-hall-nav="true"]').getAttribute('data-has-festival'), null);
  assert.equal(document.querySelector('[data-testid="hub-ny27-btn"]'), null);
  b.close();

  // 3. Layered NewYear overlay opened from Activity Hall: ESC closes overlay back to same tab,
  //    then switching tab & ESC closes Activity Hall and restores focus to external HUD opener.
  const { NewYearNianshouModal } = await import('../../../src/components/NewYearNianshouModal.tsx');
  const { getNewYearNianshouSummary } = await import('../../../shared/newYearNianshou.ts');
  t.mock.method(audio, 'playSfx', () => {});
  const snapshot = demo();
  const mockStatus = {
    eventKey: 'newyear_2027_nianshou',
    phase: 'qualify',
    qualified: true,
    claimed: false,
    canClaimNow: true,
    serverNowMs: Date.UTC(2027, 0, 2, 2, 0, 0),
    qualifyEndMs: Date.UTC(2027, 0, 3, 15, 59, 59),
    claimDeadlineMs: Date.UTC(2027, 0, 10, 15, 59, 59),
    summary: getNewYearNianshouSummary(),
  };

  function LayeredHost() {
    const [hubOpen, setHubOpen] = useState(false);
    const [nyOverlay, setNyOverlay] = useState(false);
    useLayoutEffect(() => {
      if (hubOpen && document.activeElement instanceof HTMLElement && document.activeElement.closest('[inert]')) {
        document.activeElement.blur();
      }
    }, [hubOpen]);
    return h('div', null,
      h('div', { className: 'v2-ow-live', inert: hubOpen },
        h('button', {
          type: 'button',
          'aria-label': '活动大厅',
          onClick: () => setHubOpen(true),
        }, '活动大厅'),
      ),
      hubOpen && h(ActivitiesHubModal, {
        save: snapshot,
        now: Date.UTC(2027, 0, 2, 2, 0, 0),
        onUpdateSave: () => {},
        onToast: () => {},
        onOpenNewYearModal: () => setNyOverlay(true),
        onClose: () => { setNyOverlay(false); setHubOpen(false); },
      }),
      nyOverlay && h(NewYearNianshouModal, {
        status: mockStatus,
        tutorialStep: 6,
        onClaim: async () => {},
        onClose: () => setNyOverlay(false),
      }),
    );
  }

  mount(LayeredHost);
  const opener = label('活动大厅');
  act(() => { opener.focus(); });
  await click(opener);
  await choose('绝版气象馆');
  const nyBtn = one('[data-testid="hub-ny27-btn"]');
  act(() => { nyBtn.focus(); });
  await click(nyBtn);
  const nyModal = one('[data-testid="ny27-nianshou-modal"]');
  assert.ok(nyModal, 'NewYear overlay should open above Activity Hall');

  // Make all buttons visible in JSDOM (offsetParent !== null) so both traps evaluate real focusables.
  for (const btn of document.querySelectorAll('button')) {
    Object.defineProperty(btn, 'offsetParent', { configurable: true, value: document.body });
  }
  const nyOrder = [
    one('[data-testid="ny27-close-btn"]'),
    one('[data-testid="ny27-claim-btn"]'),
    one('[data-testid="ny27-later-btn"]'),
  ];
  // Simulate native browser Tab / Shift+Tab progression when not defaultPrevented by focus trap.
  const pressTab = (shiftKey = false) => {
    const prevented = key('Tab', { shiftKey });
    if (!prevented) {
      const idx = nyOrder.indexOf(document.activeElement);
      assert.ok(idx >= 0, 'activeElement must stay inside NewYear overlay');
      const nextIdx = shiftKey ? (idx - 1 + nyOrder.length) % nyOrder.length : (idx + 1) % nyOrder.length;
      act(() => { nyOrder[nextIdx].focus(); });
    }
    return document.activeElement?.getAttribute?.('data-testid');
  };

  assert.equal(document.activeElement?.getAttribute?.('data-testid'), 'ny27-close-btn');
  // Forward Tab must reach ny27-claim-btn without underlying Scene trap deadlocking focus!
  assert.deepEqual(
    [pressTab(false), pressTab(false), pressTab(false)],
    ['ny27-claim-btn', 'ny27-later-btn', 'ny27-close-btn'],
    'forward Tab ring must visit close -> claim -> later -> close',
  );
  // Reverse Shift+Tab must visit later -> claim -> close!
  assert.deepEqual(
    [pressTab(true), pressTab(true), pressTab(true)],
    ['ny27-later-btn', 'ny27-claim-btn', 'ny27-close-btn'],
    'reverse Shift+Tab ring must visit later -> claim -> close',
  );

  // First ESC closes ONLY NewYear overlay; Activity Hall remains on 绝版气象馆 and regains Tab focus ring!
  key('Escape');
  assert.equal(document.querySelector('[data-testid="ny27-nianshou-modal"]'), null);
  assert.equal(one('[data-modal="activities_hub"]').getAttribute('aria-label'), '绝版气象馆');
  assert.equal(document.activeElement, one('[data-testid="hub-ny27-btn"]'), 'focus returns to hub-ny27-btn');
  // Underlying Scene trap is back at the top of the LIFO stack: Tab from last control wraps to .sc-back!
  const sceneFocusables = [...one('[data-modal="activities_hub"]').querySelectorAll('button:not([disabled])')];
  for (const btn of sceneFocusables) {
    Object.defineProperty(btn, 'offsetParent', { configurable: true, value: document.body });
  }
  act(() => { sceneFocusables[sceneFocusables.length - 1].focus(); });
  assert.equal(key('Tab'), true, 'Scene trap resumes wrapping Tab after overlay closes');
  assert.equal(document.activeElement, sceneFocusables[0]);

  // Switch tab and press ESC to close Activity Hall -> focus returns to external opener!
  await choose('七星神龙');
  key('Escape');
  await tick();
  assert.equal(document.querySelector('[data-modal="activities_hub"]'), null);
  assert.equal(document.activeElement, opener, 'focus restores to external 活动大厅 opener after layered overlay flow');
  unmount();
});

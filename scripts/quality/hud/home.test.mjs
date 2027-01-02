import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { act, all, click, key, label, mount, one, unmount } from '../dom.mjs';
import { HomeHud } from '../../../src/components/HomeHud.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { TUTORIAL_STEPS, tutorialCallout } from '../../../src/data/world.ts';

const art = name => './assets/v2/overworld/' + name + '.png';
const ui = name => './assets/ui/' + name + '.png';
const ticket = './assets/v2/story/story_episode_ticket.png';
const src = node => node.getAttribute('src');
const images = root => [...root.querySelectorAll('img')].map(src);
const buttonNames = group => all(group + ' button').map(b => b.ariaLabel);
const badge = b => b.querySelector('.home-hd-badge')?.textContent;

function stage(n) {
  const def = TUTORIAL_STEPS[n];
  return {
    tutorialStep: n, currentTutDef: def, unlockedSet: new Set(def.unlocks),
    activeQuest: { targetMap: def.targetMap, objective: '去找远方的同伴' },
  };
}

function home(t, patch = {}) {
  const calls = [];
  const gates = [];
  const sounds = [];
  const block = new Set();
  const fresh = new Set();
  t.mock.method(audio, 'playSfx', name => sounds.push(name));
  const change = mount(HomeHud, {
    mapId: 'home', mapName: '我的小屋', mapSubtitle: '0001 源深镇',
    playerName: '小星', avatarSrc: './assets/v2/onboarding/trainer_boy_v2.png',
    trainerId: '76000001', pearls: 1200, badgeCount: 2, stamina: 80, maxStamina: 100,
    trainerCp: 500, calendar: '第 1 天', eventText: '', goBubbleText: '出发',
    spotlight: false, blocked: false,
    ...stage(6), guidesSkipped: false, dialogueOpen: false, hideMode: 0,
    onlineHereCount: 3, authUser: true, mpConnected: true, syncStatus: 'synced', muted: false,
    isFullscreen: false, activityScore: 36, hasClaimableActivityChest: false, claimableGoals: 0,
    unreadMailCount: 0, hasDailySummonReady: false, quwanTimesUnread: false,
    isFreshBadge: key => fresh.has(key),
    openLockedOrModal: (gate, invoke) => {
      gates.push(gate);
      if (!block.has(gate)) invoke();
    },
    onOpenModal: data => calls.push(data),
    onTravelToMap: map => calls.push({ map }),
    onGoQuest: () => calls.push('go'),
    onShowToast: (msg, duration) => calls.push({ msg, duration }),
    onCycleHideMode: () => calls.push('cycle'),
    onRetrySync: () => calls.push('retry'),
    onToggleMute: () => calls.push('mute'),
    onToggleFullscreen: () => calls.push('fullscreen'),
    onOpenWorldChat: () => calls.push('chat'),
    ...patch,
  });
  return { change, calls, gates, sounds, block, fresh };
}

function hover(el) {
  act(() => el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })));
}
function press(el) {
  act(() => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })));
}
function checkArt() {
  const entries = all('img');
  assert.ok(entries.length > 4);
  for (const img of entries) {
    const path = src(img);
    assert.match(path, /^\.\/assets\/[A-Za-z0-9_/.-]+\.png$/);
    assert.equal(img.getAttribute('alt'), '');
    assert.ok(existsSync('public/' + path), 'missing published art ' + path);
  }
  assert.ok(all('button').every(b => b.type === 'button' && !b.disabled));
}

const dockButtons = ['精灵背包','我的背包','精灵图鉴','道具商城'];

test('the real seven tutorial definitions reveal actions and stage artwork in order', async t => {
  const b = home(t, stage(0));
  const fullDock = [...dockButtons, '人物换装'];
  const docks = [[], ['精灵背包'], dockButtons, fullDock, fullDock, fullDock];
  const targets = ['和小武热身','去11 号公路','去扇贝镇','出发','去蓝星镇','去春雷市'];
  for (const [n, buttons] of docks.entries()) {
    b.change(stage(n));
    const hint = n === 0 ? '点小武来一场热身对战，之后再出发去 11 号公路。' : TUTORIAL_STEPS[n].hint;
    const callout = tutorialCallout(n, TUTORIAL_STEPS[n].upcomingLabel);
    const storyBtn = one('[data-testid="v2-ow-story-btn"]');
    assert.equal(storyBtn.ariaLabel, `${callout.heading} · ${callout.title}`);
    await click(storyBtn);
    assert.deepEqual(b.calls.pop(), { msg: `${callout.heading} · ${callout.title}  ${hint}`, duration: 3600 });
    assert.equal(b.sounds.pop(), 'click');
    const go = one('[data-testid="v2-ow-quest-guide"]');
    assert.equal(go.ariaLabel, '继续主线冒险，' + targets[n]);
    await click(go);
    assert.equal(b.calls.pop(), 'go');
    assert.deepEqual(buttonNames('.home-hd-quick'), n === 0 ? ['福利'] : ['目标','福利']);
    assert.deepEqual(buttonNames('[data-testid="v2-ow-dock"]'), buttons);
    assert.equal(all('[data-testid="v2-ow-dock"]').length, buttons.length ? 1 : 0);
    assert.equal(all('[data-testid="v2-ow-world-compass"]').length, n >= 3 ? 1 : 0);
    assert.equal(all('.home-hd-manor-btn').length, 0);
    checkArt();
  }
  b.change({ ...stage(2), activeQuest: null });
  assert.equal(one('[data-testid="v2-ow-quest-guide"]').ariaLabel, '继续主线冒险，继续冒险');
  b.change({ dialogueOpen: true });
  assert.equal(all('[data-testid="v2-ow-story-btn"],[data-testid="v2-ow-quest-guide"],[data-testid="v2-ow-dock"]').length, 0);
  b.change({ ...stage(6), dialogueOpen: false });
  assert.deepEqual(buttonNames('[data-testid="v2-ow-dock"]'), [...dockButtons, '人物换装', '小屋百宝箱']);
  assert.equal(all('.hud-upcoming-box').length, 0);
  assert.equal(one('[data-testid="v2-ow-story-btn"]').ariaLabel, '主线剧情手账');
  await click('[data-testid="v2-ow-story-btn"]');
  assert.deepEqual(b.calls.pop(), { kind: 'story' });
});

test('the normal tray and world compass dispatch the right map, party, inventory, dex, shop and costume requests through their gates', async t => {
  const b = home(t);
  const tray = one('[data-testid="v2-ow-dock"]');
  assert.equal(src(tray.querySelector('.v2-ow-dock-rail-bg')), art('sunny_dock_tray'));
  await click(one('[data-testid="v2-ow-world-compass"]'));
  assert.deepEqual(b.calls.pop(), { kind: 'world_map' });
  const modals = [
    ['精灵背包', { kind:'party' }],
    ['我的背包', { kind:'shop', tab:'bag' }],
    ['精灵图鉴', { kind:'pokedex' }],
    ['道具商城', { kind:'shop', tab:'shop' }],
    ['人物换装', { kind:'shop', tab:'costume' }],
  ];
  for (const [name, expected] of modals) {
    const button = label(name, tray);
    await click(button);
    assert.deepEqual(b.calls.pop(), expected);
  }
  assert.deepEqual(b.gates, ['world_map','bag_sprite','pokedex','shop','costume_person']);
  b.block.add('world_map');
  await click(one('[data-testid="v2-ow-world-compass"]'));
  assert.equal(b.calls.length, 0);
  b.fresh.add('bag_sprite');
  b.change({ unlockedSet: new Set(['bag_sprite']) });
  assert.deepEqual(buttonNames('[data-testid="v2-ow-dock"]'), ['精灵背包','我的背包','小屋百宝箱']);
  b.change({ unlockedSet: new Set(['pokedex']) });
  assert.deepEqual(buttonNames('[data-testid="v2-ow-dock"]'), ['精灵图鉴','小屋百宝箱']);
  b.change({ unlockedSet: new Set() });
  assert.equal(all('[data-testid="v2-ow-dock"],.home-hd-manor-btn').length, 0);
});

test('privacy view, retry, sound, mobile fullscreen and the three services have independent actions', async t => {
  const b = home(t);
  assert.equal(one('.v2-ow-arrival-title').textContent, '我的小屋');
  assert.equal(one('.v2-ow-arrival-sub').textContent, '源深镇');
  assert.equal(all('.home-hd-services button').length, 3);
  const view = label('切换显示模式');
  assert.equal(src(view.querySelector('img')), art('sunny_story_badge'));
  assert.equal(view.hasAttribute('title'), false);
  assert.equal(view.querySelector('svg').getAttribute('width'), '21');
  await click(view);
  assert.equal(b.calls.pop(), 'cycle');
  assert.equal(b.sounds.pop(), 'cardSnap');
  b.change({ hideMode: 1, mpConnected: false });
  assert.equal(view.hasAttribute('title'), false);
  b.change({ hideMode: 2 });
  assert.ok(view.querySelector('path[stroke="#FF5A4E"]'));
  const mute = label('静音');
  assert.equal(mute.hasAttribute('title'), false);
  assert.equal(src(mute.querySelector('img')), art('icon_sound_on'));
  await click(mute);
  assert.equal(b.calls.pop(), 'mute');
  b.change({ muted: true });
  assert.equal(label('开启声音').hasAttribute('title'), false);
  assert.equal(src(label('开启声音').querySelector('img')), art('icon_sound_muted'));
  assert.equal(all('.home-hd-sync').length, 0);
  for (const [syncStatus, name] of [
    ['offline','暂未联网保存'],
    ['conflict','存档保存提醒'],
  ]) {
    b.change({ syncStatus });
    const retry = label(name);
    assert.equal(retry.hasAttribute('title'), false);
    assert.ok(retry.matches('.hud-sync-warn-btn.home-hd-sync'));
    await click(retry);
    assert.equal(b.calls.pop(), 'retry');
    assert.equal(b.sounds.pop(), 'click');
  }
  b.change({ authUser: false });
  assert.equal(all('.home-hd-sync').length, 0);
  for (const [kind, title, icon] of [
    ['updates','更新公告','mini_news'], ['feedback','意见信箱','mini_feedback'], ['settings','游戏设置','mini_settings'],
  ]) {
    const button = label(title, one('.h13-pill-sats.home-hd-services'));
    assert.equal(button.hasAttribute('title'), false);
    assert.equal(src(button.querySelector('img')), art(icon));
    await click(button);
    assert.deepEqual(b.calls.pop(), { kind });
    assert.equal(b.sounds.pop(), 'click');
  }
  for (const [isFullscreen, mobileFullscreen, name, path] of [
    [false,true,'全屏游玩','M4 9V4'], [true,false,'退出全屏','M9 4V9'],
  ]) {
    b.change({ isFullscreen, mobileFullscreen });
    const fs = label(name);
    assert.equal(fs.hasAttribute('title'), false);
    assert.ok(fs.querySelector('path').getAttribute('d').startsWith(path));
    await click(fs);
    assert.equal(b.calls.pop(), 'fullscreen');
  }
});

test('quick links, invitation counts and unread totals use thresholds without leaking sender names', async t => {
  const b = home(t);
  const bar = one('.hud-top-right-icons.home-hd-quick[aria-label="小屋常用入口"]');
  assert.equal(bar.dataset.homeGrid, 'true');
  assert.deepEqual(buttonNames('.home-hd-quick'), ['活动大厅','活跃','签到','竞技','好友','精灵邮箱']);
  assert.deepEqual(all('.home-hd-quick-btn .home-hd-ticket > span').map(n => n.textContent),
    ['活动大厅','活跃','签到','竞技','好友','邮箱']);
  assert.equal(label('活动大厅', bar).dataset.quickWide, 'true');
  const expected = [
    ['活动大厅',art('icon_top_events'),{kind:'activities_hub',initialTab:'meicaolu'}],
    ['活跃',ui('hud_blessing_star'),{kind:'daily_activity',initialTab:'activity'}],
    ['签到',ui('icon_thermo'),{kind:'home',tab:'daily'}],
    ['竞技',ui('icon_challenge'),{kind:'pvp'}],
    ['好友',art('mini_friends'),{kind:'friends'}],
    ['精灵邮箱',art('mini_mail'),{kind:'mailbox'}],
  ];
  for (const [name, image, action] of expected) {
    const btn = label(name, bar);
    assert.equal(btn.hasAttribute('title'), false);
    assert.deepEqual(images(btn), [image, ticket]);
    assert.equal(btn.hasAttribute('aria-description'), false);
    await click(btn);
    assert.deepEqual(b.calls.pop(), action);
  }
  assert.equal(all('.home-hd-quick .home-hd-badge').length, 0);
  b.change({ incomingFriendCount: 9, unreadMailCount: 99, claimableGoals: 4, quwanTimesUnread: true,
    hasClaimableActivityChest: true, unreadWorldChatCount: 9, hasDailySummonReady: true });
  assert.equal(badge(label('好友')), '9');
  assert.equal(badge(label('活跃')), '36');
  assert.equal(label('活跃').getAttribute('aria-description'), '提醒 36');
  assert.equal(badge(label('精灵信箱，有 99 封未读新信')), '99');
  assert.equal(badge(label('小屋百宝箱')), '6');
  await click(label('小屋百宝箱'));
  assert.equal(badge(label('小屋百宝箱')), undefined);
  assert.equal(badge(label('世界聊天')), '9');
  assert.equal(badge(label('趣丸时报')), '新');
  assert.equal(badge(label('成长目标')), '4');
  b.change({ incomingFriendCount:10, unreadMailCount:100, unreadWorldChatCount:10 });
  assert.equal(badge(label('好友')), '9+');
  assert.equal(badge(label('世界聊天')), '9+');
  const mailbox = label('精灵信箱，有 100 封未读新信', bar);
  assert.equal(mailbox.hasAttribute('title'), false);
  assert.equal(mailbox.textContent, '新信99+');
  b.change({ authUser: false });
  assert.equal(all('[data-home-shortcut=world_chat]').length, 0);
  await click(label('收起百宝箱'));
  assert.equal(badge(label('小屋百宝箱')), '5');
  b.change({ authUser: true, onOpenWorldChat: undefined });
  await click(label('小屋百宝箱'));
  assert.equal(all('[data-home-shortcut=world_chat]').length, 0);
});

test('all drawer tiles dispatch their exact actions and restore the compact layout', async t => {
  const b = home(t);
  const satchel = label('小屋百宝箱');
  assert.equal(satchel.getAttribute('aria-expanded'), 'false');
  assert.equal(satchel.hasAttribute('aria-controls'), false);
  hover(satchel);
  assert.equal(b.sounds.pop(), 'uiHover');
  await click(satchel);
  assert.equal(b.sounds.pop(), 'uiOpen');
  assert.equal(satchel.getAttribute('aria-expanded'), 'true');
  assert.equal(satchel.getAttribute('aria-controls'), 'home-toolbox');
  assert.equal(satchel.textContent, '收起');
  const drawer = one('#home-toolbox.home-hd-toolbox-drawer[role=region]');
  assert.equal(drawer.ariaLabel, '小屋百宝箱');
  assert.equal(one('.home-hd-toolbox-title').textContent, '小屋百宝箱');
  assert.deepEqual(all('.home-hd-toolbox-group[role=group]').map(n => n.ariaLabel), ['伙伴','日常','冒险']);
  checkArt();
  const rows = [
    ['iv','天赋强化','./assets/items/iv_stone.png',{kind:'home',tab:'iv'},'iv_nature'],
    ['nature','性格培育','./assets/items/nature_tonic.png',{kind:'home',tab:'nature'},'iv_nature'],
    ['effort','努力转盘',ui('icon_wheel'),{kind:'home',tab:'wheel'}],
    ['workshop','努力工坊',art('spot_workshop'),{kind:'ev_allocator'}],
    ['charm','护符盘',ui('hud_blessing_star'),{kind:'home',tab:'charm'},'charm_board'],
    ['breed','孵蛋繁殖','./assets/items/egg_gold.png',{kind:'egg_hatchery'}],
    ['constellation','星座祝福',ui('hud_constellation'),{kind:'constellation'}],
    ['pokedex','精灵图鉴',art('dock_dex'),{kind:'pokedex'},'pokedex'],
    ['activity','每日活跃',ui('hud_blessing_star'),{kind:'daily_activity',initialTab:'activity'}],
    ['thermo','每日签到',ui('icon_thermo'),{kind:'home',tab:'daily'}],
    ['feast','小屋大餐',ui('icon_feast'),{kind:'hunt_3tier',initialKind:'feast'}],
    ['goal','成长目标',art('mini_rank'),{kind:'goals'}],
    ['island_calendar','岛屿日历',art('mini_daily'),{kind:'island_calendar'}],
    ['times','趣丸时报',art('mini_news'),{kind:'quwan_times'}],
    ['events','活动大厅',art('icon_top_events'),{kind:'activities_hub',initialTab:'meicaolu'}],
    ['story','冒险故事',art('icon_story_scroll'),{kind:'story'}],
    ['costume','服装换装',art('dock_costume'),{kind:'shop',tab:'costume'},'costume_person'],
    ['pvp','竞技场',ui('icon_challenge'),{kind:'pvp'}],
    ['leaderboard','全服榜单',ui('icon_goal'),{kind:'leaderboard'}],
    ['mailbox','精灵邮箱',art('mini_mail'),{kind:'mailbox'}],
    ['friends','好友串门',art('mini_friends'),{kind:'friends'}],
    ['world_chat','世界聊天',art('icon_chat_emote'),'chat'],
  ];
  assert.deepEqual(all('[data-home-shortcut]').map(tile => tile.dataset.homeShortcut), rows.map(row => row[0]));
  for (const [id, title, icon, action, gate] of rows) {
    const el = one('[data-home-shortcut=' + id + ']');
    assert.equal(el.ariaLabel, title);
    assert.deepEqual(images(el), [art('sunny_drawer_tile'), icon]);
    hover(el);
    assert.equal(b.sounds.pop(), 'uiHover');
    await click(el);
    assert.equal(all('#home-toolbox').length, 0);
    assert.deepEqual(b.calls.pop(), action);
    if (gate) assert.equal(b.gates.pop(), gate);
    await click(satchel);
  }
  b.change({ unlockedSet: new Set(['world_map']) });
  assert.equal(all('[data-home-shortcut=breed]').length, 0);
});

test('drawer closes on outside input, not on IME, clicks inside it or stale listeners', async t => {
  const b = home(t);
  const satchel = label('小屋百宝箱');
  const open = () => Boolean(document.getElementById('home-toolbox'));
  await click(satchel);
  press(one('.home-hd-group-name'));
  press(satchel.querySelector('img'));
  press(window);
  assert.equal(open(), true);
  assert.equal(key('Escape', { isComposing: true }), false);
  assert.equal(open(), true);
  key('a');
  assert.equal(open(), true);
  one('.home-hd-toolbox-close').focus();
  assert.equal(key('Escape'), true);
  assert.equal(open(), false);
  assert.equal(document.activeElement, satchel);
  assert.equal(b.sounds.pop(), 'uiClose');
  assert.equal(key('Escape'), false);
  for (const shortcut of ['M', 'k', 'P', 'B', 'h']) {
    await click(satchel);
    assert.equal(key(shortcut), false);
    assert.equal(open(), false);
  }
  await click(satchel);
  press(one('.v2-ow-arrival-title'));
  assert.equal(open(), false);
  await click(satchel);
  await click(satchel);
  assert.equal(open(), false);
  assert.equal(b.sounds.pop(), 'uiClose');
  await click(satchel);
  b.change({ dialogueOpen: true });
  assert.equal(all('#home-toolbox,.home-hd-quick,[data-testid="v2-ow-dock"],.home-hd-manor-btn').length, 0);
  b.change({ dialogueOpen: false });
  assert.equal(open(), false);
  await click(satchel);
  b.change(stage(3));
  b.change(stage(6));
  assert.equal(open(), false);
  await click(satchel);
  unmount();
  assert.equal(key('Escape'), false);
});

test('the manor uses its gate and an unavailable picture triggers the real local fallback', async t => {
  const b = home(t);
  const manor = label('前往精灵庄园（每日召唤）');
  assert.ok(manor.matches('.hud-float-icon-btn.h13-room-manor-btn.home-hd-manor-btn'));
  assert.equal(manor.hasAttribute('title'), false);
  assert.deepEqual(images(manor), [art('spot_summon'), ticket]);
  assert.equal(badge(manor), undefined);
  b.fresh.add('zhuangyuan');
  b.change();
  assert.equal(badge(manor), '新');
  b.fresh.clear();
  b.change({ hasDailySummonReady: true });
  assert.equal(badge(manor), '新');
  b.block.add('zhuangyuan');
  hover(manor);
  assert.equal(b.sounds.pop(), 'uiHover');
  await click(manor);
  assert.equal(b.calls.length, 0);
  b.block.clear();
  await click(manor);
  assert.deepEqual(b.gates, ['zhuangyuan', 'zhuangyuan']);
  assert.deepEqual(b.calls, [{ map: 'manor' }]);
  const img = manor.querySelector('img');
  img.setAttribute('src', './assets/v2/overworld/spot_summon.webp');
  act(() => img.dispatchEvent(new Event('error')));
  assert.equal(src(img), art('spot_summon'));
  assert.equal(img.dataset.cdnFallbackApplied, '1');
});

test('non-home world menu gates charm board during FTUE steps 0-4 and opens it once unlocked on routes and towns', async t => {
  const b = home(t, { mapId: 'route11', mapName: '11 号公路', mapSubtitle: '微风步道', ...stage(0) });
  for (const step of [0, 1]) {
    b.change(stage(step));
    assert.equal(all('button[aria-label="冒险菜单"]').length, 0);
  }
  for (const step of [2, 3, 4]) {
    b.change(stage(step));
    await click(label('冒险菜单'));
    const menu = one('#world-menu.v2-ow-live-menu[role=region]');
    assert.equal(all('button[aria-label="护符盘"]', menu).length, 0);
    await click(label('冒险菜单'));
  }

  // Step 5 unlocks charm_board even before step 6 finishes FTUE.
  b.fresh.add('charm_board');
  b.change({ ...stage(5), mapId: 'chunlei', mapName: '春雷市' });
  const menuBtn = label('冒险菜单');
  assert.equal(badge(menuBtn), '1');
  await click(menuBtn);
  const step5Menu = one('#world-menu');
  const step5Charm = label('护符盘', step5Menu);
  assert.equal(badge(step5Charm), '新');
  assert.deepEqual(images(step5Charm), [art('sunny_drawer_tile'), ui('hud_blessing_star')]);
  await click(step5Charm);
  assert.equal(all('#world-menu').length, 0);
  assert.equal(b.gates.pop(), 'charm_board');
  assert.deepEqual(b.calls.pop(), { kind: 'home', tab: 'charm' });

  // Step 6 on route11 and shanbei exposes charm board and respects gate blocking.
  b.fresh.clear();
  for (const [mapId, mapName] of [['route11', '11 号公路'], ['shanbei', '扇贝镇']]) {
    b.change({ ...stage(6), mapId, mapName });
    await click(label('冒险菜单'));
    const menu = one('#world-menu');
    checkArt();
    const charmBtn = label('护符盘', menu);
    b.block.add('charm_board');
    await click(charmBtn);
    assert.equal(all('#world-menu').length, 0);
    assert.equal(b.gates.pop(), 'charm_board');
    assert.equal(b.calls.length, 0);
    b.block.clear();
    await click(label('冒险菜单'));
    await click(label('护符盘', one('#world-menu')));
    assert.equal(all('#world-menu').length, 0);
    assert.equal(b.gates.pop(), 'charm_board');
    assert.deepEqual(b.calls.pop(), { kind: 'home', tab: 'charm' });
  }
});

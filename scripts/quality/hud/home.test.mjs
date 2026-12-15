import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { act, all, click, key, label, mount, one, unmount } from '../dom.mjs';
import { HomeHud } from '../../../src/components/HomeHud.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { TUTORIAL_STEPS } from '../../../src/data/world.ts';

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
    assert.equal(img.getAttribute('draggable'), 'false');
    assert.equal(img.getAttribute('alt'), '');
    assert.ok(existsSync('public/' + path), 'missing published art ' + path);
  }
  assert.ok(all('button').every(b => b.type === 'button' && !b.disabled));
}

const trayButtons = ['打开大地图','精灵背包','我的背包','精灵图鉴','道具商城'];
const trayArt = ['hud_world_compass','dock_party','dock_bag','dock_dex','dock_shop'].map(art);

test('the real seven tutorial definitions reveal actions and stage artwork in order', async t => {
  const b = home(t, stage(0));
  const docks = [[], ['精灵背包'], trayButtons.slice(1), trayButtons, trayButtons, trayButtons];
  const icons = [ui('icon_challenge'), art('dock_party'), art('hud_world_compass'),
    art('dock_home'), ui('icon_challenge'), ui('party_badge_mega')];
  const targets = ['和小武热身','去11 号公路','去扇贝镇','去我的小屋','去蓝星镇','去春雷市'];
  const titles = ['精灵对战','精灵捕捉','世界地图','小屋工坊','对战中心','主宠超进化'];
  for (const [n, buttons] of docks.entries()) {
    b.change(stage(n));
    const hint = n === 0 ? '点小武来一场热身对战，之后再出发去 11 号公路。' : TUTORIAL_STEPS[n].hint;
    const next = one('.hud-upcoming-box.home-hd-next');
    assert.equal(next.title, hint);
    assert.equal(next.querySelector('.home-hd-next-copy').textContent,
      ([3,4].includes(n) ? '已开启' : '即将开启') + titles[n]);
    assert.deepEqual(images(next), [art('sunny_avatar_bar'), icons[n]]);
    await click(next);
    assert.deepEqual(b.calls.pop(), { msg: hint, duration: 3600 });
    assert.equal(b.sounds.pop(), 'click');
    const go = one('.hud-go-cluster.is-room .go-quest-arrow.home-hd-go');
    assert.equal(go.textContent, targets[n]);
    assert.equal(go.title, n === 0 ? hint : '去找远方的同伴');
    assert.equal(go.ariaLabel, '继续主线冒险，' + targets[n]);
    assert.deepEqual(images(go), [art('sunny_quest_pill'), n === 0 ? './assets/npcs/xiaowu.png' : art('dock_exit')]);
    await click(go);
    assert.equal(b.calls.pop(), 'go');
    assert.deepEqual(buttonNames('.home-hd-quick'), n === 0 ? ['福利'] : ['目标','福利']);
    assert.deepEqual(buttonNames('.home-hd-tray'), buttons);
    assert.equal(all('.home-hd-tray').length, buttons.length ? 1 : 0);
    if (buttons.length) {
      const tray = one('[aria-label="小屋快捷栏"][role=group]');
      assert.ok(tray.classList.contains('home-hd-tray--early'));
      assert.equal(tray.classList.contains('home-hd-tray--single'), n === 1);
      assert.equal(src(one('.home-hd-deck')), art(n === 1 ? 'sunny_drawer_tile' : 'sunny_dock_tray'));
    }
    assert.equal(all('.home-hd-manor-btn').length, 0);
    checkArt();
  }
  b.change({ ...stage(2), activeQuest: null });
  assert.equal(one('.home-hd-go').ariaLabel, '继续主线冒险，继续冒险');
  assert.equal(one('.home-hd-go').title, '继续主线冒险');
  b.change({ dialogueOpen: true });
  assert.equal(all('.home-hd-next,.home-hd-go,.home-hd-tray').length, 0);
  assert.deepEqual(buttonNames('.home-hd-quick'), ['目标','福利']);
  b.change({ ...stage(6), dialogueOpen: false });
  assert.deepEqual(buttonNames('.home-hd-tray'), [...trayButtons, '小屋百宝箱']);
  assert.equal(all('.home-hd-tray--early,.home-hd-tray--single,.home-hd-go,.hud-upcoming-box').length, 0);
  assert.equal(one('.home-hd-next').textContent, '主线冒险去神兽山');
  assert.equal(one('.home-hd-next').title, '去找远方的同伴');
  assert.equal(src(one('.home-hd-next-emblem')), art('icon_story_scroll'));
  await click('.home-hd-next');
  assert.equal(b.calls.pop(), 'go');
  b.change({ activeQuest: null });
  assert.equal(one('.home-hd-next').textContent, '旅行手册冒险故事');
  assert.equal(one('.home-hd-next').title, '查看冒险故事');
  await click('.home-hd-next');
  assert.deepEqual(b.calls.pop(), { kind: 'story' });
});

test('the normal tray dispatches the right map, party, inventory, dex and shop requests through their gates', async t => {
  const b = home(t);
  const tray = one('.home-hd-tray');
  assert.equal(src(tray.querySelector('.home-hd-deck')), art('sunny_dock_tray'));
  assert.deepEqual(images(tray), [art('sunny_dock_tray'), ...trayArt, art('icon_top_menu')]);
  assert.deepEqual(all('.home-hd-dock-btn').map(n => n.title),
    ['打开大地图 (M)','精灵背包 (P)','我的背包 (B)','精灵图鉴 (K)','道具商城','小屋百宝箱 · 日常福利与精灵培养']);
  assert.deepEqual(all('.home-hd-dock-btn .home-hd-link-name').map(el => el.textContent),
    ['地图','精灵','背包','图鉴','商城','百宝箱']);
  const modals = [{ kind:'world_map' }, { kind:'party' }, { kind:'shop', tab:'bag' },
    { kind:'pokedex' }, { kind:'shop', tab:'shop' }];
  for (const [i, name] of trayButtons.entries()) {
    const button = label(name, tray);
    assert.ok(button.classList.contains('hud-float-icon-btn'));
    assert.equal(button.hasAttribute('data-home-shortcut'), false);
    hover(button);
    assert.equal(b.sounds.pop(), 'uiHover');
    await click(button);
    assert.deepEqual(b.calls.pop(), modals[i]);
  }
  assert.deepEqual(b.gates, ['world_map','bag_sprite','pokedex','shop']);
  assert.deepEqual(b.sounds, ['click']);
  b.block.add('world_map');
  await click(label('打开大地图'));
  assert.equal(b.calls.length, 0);
  b.fresh.add('bag_sprite');
  b.change({ unlockedSet: new Set(['bag_sprite']) });
  assert.equal(badge(label('精灵背包')), '新');
  assert.deepEqual(buttonNames('.home-hd-tray'), ['精灵背包','我的背包','小屋百宝箱']);
  b.change({ unlockedSet: new Set(['pokedex']) });
  assert.deepEqual(buttonNames('.home-hd-tray'), ['精灵图鉴','小屋百宝箱']);
  b.change({ unlockedSet: new Set() });
  assert.equal(all('.home-hd-tray,.home-hd-manor-btn').length, 0);
});

test('privacy view, retry, sound, mobile fullscreen and the three services have independent actions', async t => {
  const b = home(t);
  assert.equal(one('.hud-map-center.home-hd-center .home-hd-map-name').textContent, '我的小屋');
  const controls = one('.h13-map-row.home-hd-controls');
  assert.equal(src(controls.querySelector('.hud-map-pill.home-hd-map-pill > img.home-hd-plate')), art('sunny_quest_pill'));
  assert.equal(all('.home-hd-services button').length, 3);
  const view = label('切换显示模式');
  assert.equal(src(view.querySelector('img')), art('sunny_story_badge'));
  assert.equal(view.title, '当前小屋为私密空间 · 点击切换视野显示');
  assert.equal(view.querySelector('svg').getAttribute('width'), '21');
  assert.equal(view.querySelector('circle').getAttribute('fill'), 'var(--gh-parch-hi)');
  assert.equal(view.querySelectorAll('circle').length, 2);
  await click(view);
  assert.equal(b.calls.pop(), 'cycle');
  assert.equal(b.sounds.pop(), 'cardSnap');
  b.change({ hideMode: 1, mpConnected: false });
  assert.equal(view.title, '切换视野显示');
  assert.equal(view.querySelector('path').getAttribute('fill'), 'var(--gh-parch-hi)');
  b.change({ hideMode: 2 });
  assert.equal(view.querySelectorAll('circle').length, 1);
  assert.ok(view.querySelector('path[stroke="#FF5A4E"]'));
  const mute = label('静音');
  assert.equal(mute.title, '点击静音');
  assert.equal(src(mute.querySelector('img')), art('icon_sound_on'));
  await click(mute);
  assert.equal(b.calls.pop(), 'mute');
  b.change({ muted: true });
  assert.equal(label('开启声音').title, '点击开启音乐与音效');
  assert.equal(src(label('开启声音').querySelector('img')), art('icon_sound_muted'));
  assert.equal(all('.home-hd-sync').length, 0);
  for (const [syncStatus, name, hint] of [
    ['offline','暂未联网保存','网络有点波动，点这里重新保存进度'],
    ['conflict','存档保存提醒','冒险进度在另一处有更新，点这里重新保存'],
  ]) {
    b.change({ syncStatus });
    const retry = label(name);
    assert.equal(retry.title, hint);
    assert.ok(retry.matches('.hud-sync-warn-btn.home-hd-sync'));
    assert.equal(retry.querySelector('svg').getAttribute('width'), '19');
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
    assert.equal(button.title, title);
    assert.ok(button.classList.contains('home-hd-service'));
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
    assert.equal(fs.title, name);
    assert.equal(fs.querySelector('svg').getAttribute('width'), '23');
    assert.equal(fs.querySelector('path').getAttribute('stroke'), 'var(--gh-parch-ink)');
    assert.ok(fs.querySelector('path').getAttribute('d').startsWith(path));
    await click(fs);
    assert.equal(b.calls.pop(), 'fullscreen');
  }
});

test('quick links, invitation counts and unread totals use thresholds without leaking sender names', async t => {
  const b = home(t);
  const bar = one('.hud-top-right-icons.home-hd-quick[aria-label="小屋常用入口"]');
  assert.deepEqual(buttonNames('.home-hd-quick'), ['活跃','签到','竞技','好友','精灵邮箱']);
  assert.deepEqual(all('.home-hd-quick-btn .home-hd-ticket > span').map(n => n.textContent),
    ['活跃','签到','竞技','好友','邮箱']);
  const expected = [
    ['活跃',ui('hud_blessing_star'),{kind:'daily_activity',initialTab:'activity'}, '每日活跃度（当前 36/100）与荣誉 VIP'],
    ['签到',art('icon_top_events'),{kind:'home',tab:'daily'},'每日签到与温度计福利'],
    ['竞技',ui('icon_challenge'),{kind:'pvp'},'趣丸竞技场 · 在线对战'],
    ['好友',art('mini_friends'),{kind:'friends'},'好友列表与小屋串门'],
    ['精灵邮箱',art('mini_mail'),{kind:'mailbox'},'精灵邮箱'],
  ];
  for (const [name, image, action, title] of expected) {
    const btn = label(name, bar);
    assert.equal(btn.title, title);
    assert.deepEqual(images(btn), [image, ticket]);
    assert.equal(btn.hasAttribute('aria-description'), false);
    await click(btn);
    assert.deepEqual(b.calls.pop(), action);
  }
  assert.equal(all('.home-hd-badge').length, 0);
  b.change({ incomingFriendCount: 9, unreadMailCount: 99, claimableGoals: 4, quwanTimesUnread: true,
    hasClaimableActivityChest: true, unreadWorldChatCount: 9, hasDailySummonReady: true });
  assert.equal(badge(label('好友')), '9');
  assert.equal(badge(label('活跃')), '36');
  assert.equal(label('活跃').getAttribute('aria-description'), '提醒 36');
  assert.equal(badge(label('精灵信箱，有 99 封未读新信')), '99');
  assert.equal(badge(label('小屋百宝箱')), '6');
  assert.ok(all('.home-hd-badge').every(n => n.getAttribute('aria-hidden') === 'true' && n.classList.contains('tabular')));
  await click(label('小屋百宝箱'));
  assert.equal(badge(label('小屋百宝箱')), undefined);
  assert.equal(badge(label('世界聊天')), '9');
  assert.equal(badge(label('趣丸时报')), '新');
  assert.equal(badge(label('成长目标')), '4');
  b.change({ incomingFriendCount:10, unreadMailCount:100, unreadWorldChatCount:10 });
  assert.equal(badge(label('好友')), '9+');
  assert.equal(badge(label('世界聊天')), '9+');
  const mailbox = label('精灵信箱，有 100 封未读新信', bar);
  assert.equal(mailbox.title, '精灵邮箱（100 封未读）');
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
  assert.deepEqual(images(satchel), [art('btn_close_round')]);
  const drawer = one('#home-toolbox.home-hd-toolbox-drawer[role=region]');
  assert.equal(drawer.ariaLabel, '小屋百宝箱');
  assert.equal(one('.home-hd-toolbox-title').textContent, '小屋百宝箱');
  assert.deepEqual(images(one('.home-hd-drawer-skin[aria-hidden=true]')),
    ['sunny_drawer_top', 'sunny_drawer_mid', 'sunny_drawer_bot'].map(art));
  assert.deepEqual(images(one('.home-hd-toolbox-close')), [art('btn_close_round')]);
  assert.deepEqual(all('.home-hd-toolbox-group[role=group]').map(n => n.ariaLabel), ['伙伴','日常','冒险']);
  assert.deepEqual(all('.home-hd-group-name').map(n => n.textContent), ['伙伴','日常','冒险']);
  checkArt();
  const rows = [
    ['iv','天赋强化','./assets/items/iv_stone.png',{kind:'home',tab:'iv'}],
    ['nature','性格培育','./assets/items/nature_tonic.png',{kind:'home',tab:'nature'}],
    ['effort','努力转盘',ui('icon_wheel'),{kind:'home',tab:'wheel'}],
    ['workshop','努力工坊',art('spot_workshop'),{kind:'ev_allocator'}],
    ['breed','孵蛋繁殖','./assets/items/egg_gold.png',{kind:'egg_hatchery'}],
    ['constellation','星座祝福',ui('hud_constellation'),{kind:'constellation'}],
    ['pokedex','精灵图鉴',art('dock_dex'),{kind:'pokedex'},'pokedex'],
    ['activity','每日活跃',ui('hud_blessing_star'),{kind:'daily_activity',initialTab:'activity'}],
    ['thermo','每日签到',ui('icon_thermo'),{kind:'home',tab:'daily'}],
    ['feast','小屋大餐',ui('icon_feast'),{kind:'hunt_3tier',initialKind:'feast'}],
    ['goal','成长目标',art('mini_rank'),{kind:'goals'}],
    ['island_calendar','岛屿日历',art('mini_daily'),{kind:'island_calendar'}],
    ['times','趣丸时报',art('mini_news'),{kind:'quwan_times'}],
    ['events','精彩活动',art('icon_top_events'),{kind:'activities_hub',initialTab:'meicaolu'}],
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
    assert.ok(el.classList.contains('home-hd-toolbox-item'));
    assert.equal(el.ariaLabel, title);
    assert.equal(el.textContent, title);
    assert.deepEqual(images(el), [art('sunny_drawer_tile'), icon]);
    assert.ok(el.querySelector('.home-hd-tile-bg'));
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
  press(one('.home-hd-map-name'));
  assert.equal(open(), false);
  await click(satchel);
  await click(satchel);
  assert.equal(open(), false);
  assert.equal(b.sounds.pop(), 'uiClose');
  await click(satchel);
  b.change({ dialogueOpen: true });
  assert.equal(all('#home-toolbox,.home-hd-quick,.home-hd-tray,.home-hd-manor-btn').length, 0);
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
  assert.equal(manor.title, '前往精灵庄园（召唤阵 / 果园 / 烹饪）');
  assert.deepEqual(images(manor), [ui('icon_manor'), ticket]);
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
  img.setAttribute('src', './assets/ui/icon_manor.webp');
  act(() => img.dispatchEvent(new Event('error')));
  assert.equal(src(img), ui('icon_manor'));
  assert.equal(img.dataset.cdnFallbackApplied, '1');
});

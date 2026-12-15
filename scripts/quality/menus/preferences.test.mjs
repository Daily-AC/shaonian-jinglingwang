import test from 'node:test';
import assert from 'node:assert/strict';
import { all, click, key, one } from '../dom.mjs';
import { game, fresh, choose, button, findButton, tick, text } from './kit.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { SettingsModal } from '../../../src/components/QuizAndMuseumModals.tsx';

async function settings(t, additions = {}) {
  const p = game(t, fresh());
  t.mock.method(audio, 'setBgmSource', p.action('source'));
  p.render = p.open(SettingsModal, {
    muted: true, bgmVol: 0.64, sfxVol: 0.23, bgmSource: 'original', theaterMode: false,
    timerEnabled: true, onToggleTheater: p.action('theater'), onToggleTimer: p.action('timer'),
    onChangeAudio: p.action('mixed'), onUpdateAudio: p.action('patch'),
    onOpenUpdates: p.action('news'), onOpenFeedback: p.action('feedback'),
    onReturnLogin: p.action('logout'), onDownloadAllAssets: p.action('preload'),
    onChangeCalendarMode: p.action('calendar'), onChangeHotSpringSpeedMode: p.action('speed'),
    ...additions,
  });
  p.calls = k => p.events.filter(e => e[0] === k).map(e => e[1]);
  await tick();
  return p;
}

test('volume keys adjust only their channel and the requested music source survives mute and unmute', async t => {
  const p = await settings(t);
  const music = one('[aria-label="背景音乐音量"]');
  const effects = one('[aria-label="动作与界面音效"]');
  assert.equal(music.getAttribute('aria-valuenow'), '64');
  assert.equal(effects.getAttribute('aria-valuenow'), '23');
  key('ArrowLeft', {}, music);
  key('ArrowUp', {}, effects);
  key('Home', {}, music);
  key('End', {}, effects);
  choose('合成旋律');
  assert.deepEqual(p.calls('patch'), [{bgmVol:0.63},{sfxVol:0.24},{bgmVol:0},{sfxVol:1},{bgmSource:'synth'}]);
  assert.deepEqual(p.calls('mixed').at(-1), { muted:true, bgmVol:0.64, sfxVol:0.23, bgmSource:'synth' });
  assert.deepEqual(p.calls('source'), ['synth']);
  p.render({ bgmSource: 'synth', bgmVol: 0.63, sfxVol: 0.24 });
  choose('已静音');
  assert.deepEqual(p.calls('mixed').at(-1), { muted:false, bgmVol:0.63, sfxVol:0.24, bgmSource:'synth' });
  p.render({ muted: false });
  choose('正常');
  assert.deepEqual(p.calls('patch').at(-1), { muted: true });
  assert.equal(p.changes, 0);
});

test('layout, guidance, timer, battle and calendar controls call the correct owner', async t => {
  const signals = [];
  const call = name => () => signals.push(name);
  const p = await settings(t, { onToggleShake:call('shake'), onToggleGuideHints:call('help'),
    onToggleAutoHealAfterBattle:call('heal'), onToggleV2Battle:call('hd'), onToggleFullscreen:call('screen'),
    onToggleRetroDateEgg:call('retro') });
  for (const label of ['战斗震屏反馈', '新手引导提示', '战后自动回复', '新版高清战斗演出', '战斗 20 秒倒计时']) choose(label);
  choose('全屏'); choose('暗边');
  choose('公历'); choose('213 复古'); choose('悠闲泡汤 10分钟');
  assert.deepEqual(signals, ['shake','help','heal','hd','screen','retro']);
  assert.equal(p.calls('timer').length, 1);
  assert.equal(p.calls('theater').length, 1);
  assert.deepEqual(p.calls('calendar'), ['gregorian','quwan']);
  assert.deepEqual(p.calls('speed'), ['classic10m']);
  p.render({ isFullscreen: true, theaterMode: true, retroDateEgg: true, hotSpringSpeedMode: 'classic10m' });
  choose('退全屏'); choose('晴空'); choose('趣丸历 214年');choose('快速泡汤 30秒');
  assert.deepEqual(signals.slice(5), ['retro','screen','retro']);
  assert.equal(p.calls('theater').length, 2);
  assert.deepEqual(p.calls('speed'), ['classic10m','fast30s']);
  assert.equal(p.changes, 0);
});

test('quality changes, local toggles and install help work without a native install prompt or fullscreen callback', async t => {
  const p = await settings(t, { bgmSource: undefined });
  for (const [label, expected] of [['省电','省电降温'],['高清','高清高帧'],['流畅','流畅均衡'],['自动','智能推荐']]) {
    choose(label);
    assert.ok(p.toasts.at(-1).includes(expected));
  }
  assert.equal(findButton('新版高清战斗演出'), undefined);
  for (const name of ['战斗震屏反馈', '新手引导提示', '战后自动回复']) {
    const before = button(name).getAttribute('aria-checked');
    choose(name);
    assert.notEqual(button(name).getAttribute('aria-checked'), before);
  }
  choose('213 复古');
  assert.equal(button('213 复古').ariaChecked, 'true');
  choose('趣丸历 214年');
  assert.equal(button('趣丸历 214年').ariaChecked, 'true');
  choose('存到桌面');
  assert.ok(one('[aria-label="存到桌面步骤说明"]'));
  assert.equal(key('Escape', { isComposing: true }), false);
  assert.equal(all('[aria-label="存到桌面步骤说明"]').length, 1);
  assert.equal(key('Escape'), true);
  assert.equal(all('[aria-label="存到桌面步骤说明"]').length, 0);
  assert.equal(p.calls('close').length, 0);
  choose('存到桌面'); choose('收起桌面添加提示');
  assert.equal(button('存到桌面').ariaExpanded, 'false');
  t.after(() => {
    delete document.documentElement.requestFullscreen;
    delete document.fullscreenElement;
    delete document.exitFullscreen;
  });
  document.documentElement.requestFullscreen = async () => { document.fullscreenElement = document.documentElement; };
  document.exitFullscreen = async () => { document.fullscreenElement = null; };
  choose('全屏'); await tick(); choose('退全屏'); await tick();
  assert.ok(button('全屏'));
  assert.equal(key('Escape'), true);
  assert.equal(p.calls('close').length, 1);
});

test('leaving the island requires confirmation, and the preloader closes the preferences before opening', async t => {
  const p = await settings(t, { playerName:'小萤', accountUsername:'local', quwanId:'70000001',
    quotaSummary: { displayDate:'2026-01-02', resetInMs: 65000, voucherBalance:11, doubleGrowthActive:true } });
  assert.ok(text().includes('小萤'));
  assert.ok(text().includes('双倍成长'));
  choose('更新公告');choose('意见信箱');
  assert.equal(p.calls('news').length,1);
  assert.equal(p.calls('feedback').length,1);
  choose('返回登录界面'); choose('取消');
  assert.equal(p.calls('logout').length,0);
  choose('返回登录界面'); choose('确认');
  assert.equal(p.calls('logout').length,1);
  click(button('预下全量资源'));
  assert.deepEqual(p.events.slice(-2).map(e => e[0]), ['close','preload']);
});

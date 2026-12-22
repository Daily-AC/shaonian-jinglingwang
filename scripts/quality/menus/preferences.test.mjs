import test from 'node:test';
import assert from 'node:assert/strict';
import { all, click, input, key, one } from '../dom.mjs';
import { game, fresh, choose, button, findButton, tick, text } from './kit.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { SettingsModal } from '../../../src/components/QuizAndMuseumModals.tsx';

async function settings(t, additions = {}) {
  const p = game(t, fresh());
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
  t.after(() => { delete document.fullscreenEnabled; });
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

test('volume sliders adjust only their channel and the requested music source survives mute and unmute', async t => {
  const p = await settings(t);
  choose('更多设置');
  const music = one('[aria-label="背景音乐音量"]');
  const effects = one('[aria-label="动作与界面音效"]');
  assert.equal(music.value, '64');
  assert.equal(effects.value, '23');
  input(music, '63');
  input(effects, '24');
  input(music, '0');
  input(effects, '100');
  choose('合成旋律');
  assert.deepEqual(p.calls('patch'), [{bgmVol:0.63},{sfxVol:0.24},{bgmVol:0},{sfxVol:1},{bgmSource:'synth'}]);
  assert.deepEqual(p.calls('mixed').at(-1), { muted:true, bgmVol:0.64, sfxVol:0.23, bgmSource:'synth' });
  assert.deepEqual(p.calls('source'), ['synth']);
  choose('收起手账');
  p.render({ bgmSource: 'synth', bgmVol: 0.63, sfxVol: 0.24 });
  choose('声音');
  assert.deepEqual(p.calls('mixed').at(-1), { muted:false, bgmVol:0.63, sfxVol:0.24, bgmSource:'synth' });
  p.render({ muted: false });
  choose('声音');
  assert.deepEqual(p.calls('patch').at(-1), { muted: true });
  assert.equal(p.changes, 0);
});

test('layout, guidance, timer, battle and calendar controls call the correct owner', async t => {
  const signals = [];
  const call = name => () => signals.push(name);
  const p = await settings(t, { onToggleShake:call('shake'), onToggleGuideHints:call('help'),
    onToggleAutoHealAfterBattle:call('heal'), onToggleV2Battle:call('hd'), onToggleFullscreen:call('screen'),
    onToggleRetroDateEgg:call('retro') });
  choose('战后自动回血');
  choose('更多设置');
  for (const label of ['战斗震屏反馈', '新手引导提示', '新版高清战斗演出', '战斗 20 秒倒计时']) choose(label);
  choose('全屏'); choose('暗边外框');
  choose('公历'); choose('213 复古'); choose('悠闲泡汤 10分钟');
  assert.deepEqual(signals, ['heal','shake','help','hd','screen','retro']);
  assert.equal(p.calls('timer').length, 1);
  assert.equal(p.calls('theater').length, 1);
  assert.deepEqual(p.calls('calendar'), ['gregorian','quwan']);
  assert.deepEqual(p.calls('speed'), ['classic10m']);
  p.render({ isFullscreen: true, theaterMode: true, retroDateEgg: true, hotSpringSpeedMode: 'classic10m' });
  choose('退全屏'); choose('晴空外框'); choose('趣丸历 214年'); choose('快速泡汤 30秒');
  assert.deepEqual(signals.slice(5), ['retro','screen','retro']);
  assert.equal(p.calls('theater').length, 2);
  assert.deepEqual(p.calls('speed'), ['classic10m','fast30s']);
  assert.equal(p.changes, 0);
});

test('quality changes, local toggles and install help work without a native install prompt or fullscreen callback', async t => {
  const p = await settings(t, { bgmSource: undefined });
  for (const [label, expected] of [['省电','省电降温'],['高清','高清高帧'],['流畅','流畅均衡']]) {
    choose(label);
    assert.ok(p.toasts.at(-1).includes(expected));
  }
  const healBefore = button('战后自动回血').getAttribute('aria-checked');
  choose('战后自动回血');
  assert.notEqual(button('战后自动回血').getAttribute('aria-checked'), healBefore);
  choose('更多设置');
  choose('自动推荐画质');
  assert.ok(p.toasts.at(-1).includes('智能推荐'));
  assert.equal(findButton('新版高清战斗演出'), undefined);
  for (const name of ['战斗震屏反馈', '新手引导提示']) {
    const before = button(name).getAttribute('aria-checked');
    choose(name);
    assert.notEqual(button(name).getAttribute('aria-checked'), before);
  }
  choose('213 复古');
  assert.equal(button('213 复古').getAttribute('aria-pressed'), 'true');
  choose('趣丸历 214年');
  assert.equal(button('趣丸历 214年').getAttribute('aria-pressed'), 'true');
  choose('存到桌面');
  assert.ok(one('[aria-label="存到桌面步骤说明"]'));
  assert.equal(key('Escape', { isComposing: true }), false);
  assert.equal(all('[aria-label="存到桌面步骤说明"]').length, 1);
  assert.equal(key('Escape'), true);
  assert.equal(all('[aria-label="存到桌面步骤说明"]').length, 0);
  assert.equal(p.calls('close').length, 0);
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
  assert.equal(p.calls('close').length, 0);
  assert.equal(key('Escape'), true);
  assert.equal(p.calls('close').length, 1);
});

test('leaving the island requires confirmation, and the preloader closes the preferences before opening', async t => {
  const p = await settings(t, { playerName:'小萤', accountUsername:'local', quwanId:'70000001',
    quotaSummary: { displayDate:'2026-01-02', resetInMs: 65000, voucherBalance:11, doubleGrowthActive:true } });
  choose('更多设置');
  assert.ok(text().includes('小萤'));
  assert.ok(text().includes('双倍成长'));
  choose('更新日志'); choose(/^问题反馈/);
  assert.equal(p.calls('news').length,1);
  assert.equal(p.calls('feedback').length,1);
  choose(/^切换账号/); choose('取消');
  assert.equal(p.calls('logout').length,0);
  choose(/^切换账号/); choose('确认');
  assert.equal(p.calls('logout').length,1);
  choose('取消');
  click(button('预下全量资源'));
  assert.deepEqual(p.events.slice(-2).map(e => e[0]), ['close','preload']);
});

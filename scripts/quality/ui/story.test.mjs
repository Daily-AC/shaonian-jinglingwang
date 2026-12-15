import assert from 'node:assert/strict';
import test from 'node:test';
import { act, all, click, clock, key, label, mount, one } from '../dom.mjs';
import { STORY_EPISODES as episodes } from '../../../src/data/storyEpisodes.ts';
import { audio } from '../../../src/engine/audio.ts';
import { createInitialStoryProgress, markStoryBattleWon } from '../../../src/engine/storyProgress.ts';
import { StoryEpisodePlayer } from '../../../src/features/story/StoryEpisodePlayer.tsx';

const [oath, gym] = episodes;
const preview = episodes.find(e => !e.playable);
const time = '2026-01-02T04:05:06.000Z';
const phase = () => one('[data-modal="story_player"]').dataset.storyPhase;
const line = () => one('.story-gh-dialogue-text').textContent;
const press = (value, flags = {}, target = document.body) => key(value, flags, target);
const choose = name => click(label(name));
const logs = () => all('.story-gh-backlog-text').map(e => e.textContent);
const failImage = selector => act(() => { one(selector).dispatchEvent(new Event('error')); });
function play(t, episode, props = {}) {
  const tick = clock(t);
  const sounds = [];
  t.mock.method(audio, 'playSfx', s => { sounds.push(s); });
  const events = { close: [], book: [], response: [], battle: [], grant: [], done: [], next: [] };
  const keep = name => (...args) => { events[name].push(args); };
  const scroll = [];
  HTMLElement.prototype.scrollIntoView = opts => scroll.push(opts);
  t.after(() => { delete HTMLElement.prototype.scrollIntoView; });
  const update = mount(StoryEpisodePlayer, {
    episode, playerName: '小溪', playerGender: 'F',
    onClose: keep('close'), onReturnToLog: keep('book'), onChoice: keep('response'),
    onTriggerBattle: keep('battle'), onClaimReward: keep('grant'),
    onCompleteEpisode: keep('done'), onSelectEpisode: keep('next'), ...props,
  });
  return { ...events, sounds, tick, update, scroll };
}

test('the first choice is mandatory, its response is inserted before the hero, and the journal keeps skipped lines', t => {
  const p = play(t, oath);
  const first = oath.dialogue[0], question = oath.dialogue[4];
  assert.equal(phase(), 'intro');
  assert.equal(one('.story-gh-intro-title').textContent, oath.title);
  assert.equal(press('Enter', { isComposing: true }), false);
  assert.equal(press('Enter', {}, one('.story-gh-intro-cta')), false);
  assert.equal(phase(), 'intro');
  assert.equal(press(' '), true);
  assert.equal(line(), '');
  p.tick(17); assert.equal(line(), '');
  p.tick(1); assert.equal(line(), first.text[0]);
  p.tick(18); assert.equal(line(), first.text.slice(0, 2));
  click('.story-gh-dialogue-box');
  assert.equal(line(), first.text);
  choose('跳过');
  assert.equal(line(), question.text);
  assert.deepEqual(all('.story-gh-choice-card').map(b => b.textContent.includes(question.choices[1].label)), [false, true]);
  choose('跳过');
  for (const k of ['0', '3', '5', 'z', 'Enter', ' ']) press(k);
  assert.equal(line(), question.text);
  assert.equal(p.response.length, 0);
  assert.equal(press('b'), true);
  const choice = question.choices[1];
  assert.deepEqual(p.response, [[choice, oath]]);
  press('Enter');
  assert.equal(line(), choice.replyLines[0].text);
  choose('记录');
  assert.equal(all('[role=dialog]').length, 1);
  assert.deepEqual(logs(), [...oath.dialogue.slice(0, 5).map(l => l.text), '【我的回答】' + choice.label, choice.replyLines[0].text]);
  assert.deepEqual(p.scroll, [{ behavior: 'auto' }]);
  press('Enter'); assert.equal(line(), choice.replyLines[0].text);
  assert.equal(press('Escape'), true);
  assert.deepEqual(logs(), []);
  assert.equal(p.close.length, 0);
  press('Enter'); press(' ');
  assert.equal(line(), oath.dialogue[5].text);
  assert.ok(one('.story-gh-dialogue-box').textContent.includes('小溪'));
  choose('跳过');
  assert.equal(phase(), 'reward');
  assert.equal(p.grant.length, 0);
  const take = label('开心收下！');
  act(() => { take.click(); take.click(); });
  assert.deepEqual(p.grant, [[oath.reward, oath]]);
  assert.deepEqual(p.done, [[oath, { isReplay: false }]]);
  assert.equal(p.sounds.filter(s => s === 'victoryFanfare').length, 1);
  click('.story-gh-clear-btn-primary');
  assert.deepEqual(p.next, [[gym, 'play']]);
});

test('the victory screen follows the actual battle result, and replaying the result never grants a second badge', t => {
  const p = play(t, gym);
  click('.story-gh-intro-cta');
  choose('跳过');
  assert.equal(phase(), 'battle');
  assert.equal(all('.story-gh-btn-azure').length, 0);
  assert.ok(one('.story-gh-opponent-name').textContent.includes(gym.battleHook.opponentName));
  choose('重看对话');
  assert.equal(phase(), 'dialogue');
  choose('跳过');
  choose('开始剧情对战！');
  assert.deepEqual(p.battle, [[gym.battleHook, gym]]);
  assert.equal(p.grant.length, 0);
  p.update({ battleWon: true });
  assert.equal(phase(), 'post_battle');
  press('Enter');
  assert.equal(line(), gym.postBattleDialogue[0].text);
  choose('跳过');
  assert.equal(phase(), 'reward');
  assert.ok(one('.story-gh-clear-stage').textContent.includes('胜利勋章'));
  choose('开心收下！');
  assert.deepEqual(p.grant, [[gym.reward, gym]]);
  assert.deepEqual(p.done, [[gym, { isReplay: false }]]);
  assert.equal(p.sounds.filter(s => s === 'badge').length, 1);
  click(all('.story-gh-clear-btn-sub')[0]);
  assert.equal(phase(), 'dialogue');
  choose('跳过');
  assert.equal(phase(), 'post_battle');
  choose('跳过');
  assert.equal(all('button').some(b => b.textContent.includes('开心收下')), false);
  assert.equal(p.grant.length, 1);
  click(all('.story-gh-clear-btn-sub')[1]);
  assert.equal(p.book.length, 1);
});

test('returning from a saved win resumes the epilogue, and moving to a new episode clears stale UI state', t => {
  const progress = markStoryBattleWon(createInitialStoryProgress(time), gym.id, gym.battleHook.id, time);
  const p = play(t, gym, { progress });
  assert.equal(phase(), 'post_battle');
  choose('记录');
  assert.equal(logs()[0], gym.postBattleDialogue[0].text);
  p.update({ episode: episodes[2] });
  assert.equal(phase(), 'intro');
  assert.deepEqual(logs(), []);
  click('.story-gh-intro-cta');
  choose('记录');
  assert.deepEqual(logs(), [episodes[2].dialogue[0].text]);
  click('.story-gh-backlog-sheet');
  assert.equal(logs().length, 1);
  click('.story-gh-backlog-overlay');
  assert.deepEqual(logs(), []);
  choose('退出');
  assert.ok(one('[aria-label=确认退出剧情]'));
  assert.equal(press('Enter'), false);
  press('Escape');
  assert.equal(p.close.length, 0);
  choose('退出');choose('继续看');
  assert.equal(all('.story-gh-confirm-bar').length, 0);
  choose('退出');choose('回故事书');
  assert.equal(p.book.length, 1);
  assert.equal(p.close.length, 0);
  assert.equal(p.grant.length, 0);
});

test('the replay shortcut can skip an already won fight without a claim or a new fanfare', t => {
  const progress = { ...createInitialStoryProgress(time), completedEpisodeIds: [oath.id, gym.id, episodes[2].id],
    claimedRewardEpisodeIds: [oath.id, gym.id] };
  const p = play(t, gym, { progress });
  assert.equal(phase(), 'intro');
  click('.story-gh-intro-cta'); choose('跳过');
  assert.equal(phase(), 'battle');
  choose('跳过对战');
  assert.equal(phase(), 'post_battle');
  choose('跳过');
  assert.equal(phase(), 'reward');
  assert.ok(one('[aria-label=重温完成结算]'));
  assert.equal(p.sounds.includes('victoryFanfare'), false);
  click('.story-gh-clear-btn-primary');
  assert.deepEqual(p.next, [[episodes[2], 'replay']]);
  assert.deepEqual([p.grant.length, p.done.length, p.battle.length], [0, 0, 0]);
});

test('previews can be read again or continued, without opening a battle or claiming a reward', t => {
  const p = play(t, preview, { onReturnToLog: undefined });
  click('.story-gh-intro-cta');
  if (phase() === 'dialogue') choose('跳过');
  assert.equal(phase(), 'preview_end');
  click('.story-gh-btn-azure');
  assert.deepEqual(p.next, [[episodes[preview.seq], 'preview']]);
  choose('再看一遍');
  assert.equal(phase(), 'dialogue');
  choose('跳过');
  choose('关闭');
  assert.equal(p.close.length, 1);
  assert.deepEqual([p.grant.length, p.done.length, p.battle.length], [0, 0, 0]);
});

test('auto mode pauses at decisions and while reading the journal, and uses a bounded reading interval', t => {
  const episode = { ...oath, dialogue: [
    { speaker: '旁白', npcKey: 'narrator', text: '风' },
    { speaker: '过路人', text: '雨'.repeat(50), speakerTitle: '送信人' },
    { speaker: '旅人', text: '雷'.repeat(100), npcKey: 'player' },
    { speaker: '过路人', text: '灯', choices: [{ id: 'stay', label: '留下' }] },
  ] };
  const p = play(t, episode, { initialPhase: 'dialogue', playerName: undefined });
  choose('自动');
  assert.equal(label('自动中').getAttribute('aria-pressed'), 'true');
  p.tick(18); assert.equal(line(), '风');
  p.tick(1499); assert.equal(line(), '风');
  p.tick(1); assert.equal(line(), '');
  press(' ');assert.equal(line().length, 50);
  choose('记录');
  p.tick(5000);assert.equal(line().length, 50);
  click('.story-gh-backlog-head button');
  p.tick(2399); assert.equal(line().length, 50);
  p.tick(1); assert.equal(line(), '');
  press(' ');assert.equal(line().length, 100);
  p.tick(3399);assert.equal(line().length, 100);
  p.tick(1);assert.equal(line(), '');
  p.tick(18);p.tick(5000);
  assert.equal(line(), '灯');
  assert.equal(p.response.length, 0);
  click('.story-gh-choice-card');
  assert.deepEqual(p.response, [[episode.dialogue[3].choices[0], episode]]);
  assert.equal(phase(), 'reward');
});

test('missing images and an unavailable battle handler never bypass the fight', t => {
  const p = play(t, gym, { initialPhase: 'battle', onTriggerBattle: undefined, onReturnToLog: undefined });
  assert.equal(one('.story-gh-btn-fire').disabled, true);
  click('.story-gh-btn-fire');
  assert.equal(phase(), 'battle');
  for (let i = 0; i < 3 && all('.story-gh-backdrop-img').length; i++) failImage('.story-gh-backdrop-img');
  assert.equal(all('.story-gh-backdrop-img').length, 0);
  assert.ok(one('.story-gh-opponent-img'));
  failImage('.story-gh-opponent-img');
  assert.equal(all('.story-gh-opponent-img').length, 0);
  choose('稍后再打');assert.equal(p.close.length, 1);
  p.update({ battleWon: true });
  choose('跳过');
  failImage('.story-gh-clear-hero-img');
  assert.ok(one('.story-gh-clear-hero-fallback'));
  p.update({ playerGender: 'M' });
  assert.ok(one('.story-gh-clear-hero-img'));
});

test('Escape closes the unblocked opening screen only after composition ends', t => {
  const p = play(t, oath);
  assert.equal(press('Escape', { isComposing: true }), false);
  assert.equal(p.close.length, 0);
  assert.equal(press('Escape'), true);
  assert.equal(p.close.length, 1);
  assert.equal(p.sounds.at(-1), 'uiClose');
});
test('mixed dialogue keeps a listener, replaces an absent image and advances to the correct reply', t => {
  const episode = { ...oath, dialogue: [
    { speaker: '左', text: '第一句', npcKey: 'xiaowu' },
    { speaker: '右', text: '第二句', npcKey: 'nurse' },
    { speaker: '左', text: '第三句', npcKey: 'xiaowu' },
    { speaker: '向导', text: '第四句', npcKey: 'guide' },
    { speaker: '旅人', text: '第五句', npcKey: 'player' },
    { speaker: '向导', text: '第六句', npcKey: 'xiaowu' },
  ] };
  const p = play(t, episode, { initialPhase: 'dialogue', heroCostumeId: 'sky_racer', playerGender: 'M' });
  for (let i = 0; i < episode.dialogue.length; i++) {
    const row = episode.dialogue[i];
    press('Enter');
    assert.equal(line(), row.text);
    assert.ok(one('.story-gh-name-plaque').textContent.includes(i === 4 ? '小溪' : row.speaker));
    if (i === 1) {
      assert.equal(one('.story-gh-listener-img').alt, '左');
      failImage('.story-gh-listener-img');
      assert.equal(all('.story-gh-listener-img').length, 0);
      failImage('.story-gh-portrait-img');
      assert.ok(one('.story-gh-portrait-medallion'));
    }
    if (i === 2) assert.equal(all('.story-gh-portrait-img').length, 0);
    if (i === 5) assert.equal(one('.story-gh-listener-img').alt, '小溪');
    press('Enter');
  }
  assert.equal(phase(), 'reward');
  assert.equal(p.grant.length, 0);
});

for (const withPost of [true, false]) {
  test('a silent introduction and ' + (withPost ? 'an epilogue' : 'no epilogue') + ' give the same one-time claim', t => {
    const episode = { ...gym, dialogue: [], postBattleDialogue: withPost ? gym.postBattleDialogue : undefined };
    const p = play(t, episode);
    press('Enter');
    assert.equal(phase(), 'battle');
    p.update({ battleWon: true });
    if (withPost) {
      assert.equal(phase(), 'post_battle');
      for (const row of gym.postBattleDialogue) {
        press('Enter');
        assert.equal(line(), row.text);
        press('Enter');
      }
    }
    assert.equal(phase(), 'reward');
    choose('开心收下！');
    assert.equal(p.grant.length, 1);
    assert.equal(p.done.length, 1);
    const other = { ...oath, dialogue: [], postBattleDialogue: episode.postBattleDialogue };
    p.update({ episode: other, battleWon: false });
    click('.story-gh-intro-cta');
    if (withPost) choose('跳过');
    assert.equal(phase(), 'reward');
    choose('开心收下！');
    assert.deepEqual(p.grant[1], [oath.reward, other]);
    assert.equal(p.done.length, 2);
  });
}

test('a number or letter chooses a line once, including a final decision in the epilogue', t => {
  const choice = { id: 'wave', label: '挥手' };
  const a = { speaker: '过客', text: '好？', choices: [choice] };
  const b = { speaker: '旅人', text: '好。', npcKey: 'player' };
  const episode = { ...oath, dialogue: [a, b], postBattleDialogue: [a] };
  const p = play(t, episode, { initialPhase: 'dialogue' });
  press(' '); assert.equal(press('1'), true);
  assert.equal(press('1'), false);
  press(' '); assert.equal(line(), '好。');
  press(' '); assert.equal(phase(), 'post_battle');
  press(' '); assert.equal(press('A'), true);
  assert.equal(phase(), 'reward');
  assert.deepEqual(p.response, [[choice, episode], [choice, episode]]);
});

test('an existing reward receipt survives an interrupted episode even if its completion still needs acknowledgement', t => {
  const progress = { ...createInitialStoryProgress(time), claimedRewardEpisodeIds: [oath.id] };
  const p = play(t, oath, { initialPhase: 'reward', progress, onSelectEpisode: undefined });
  choose('开心收下！');
  assert.deepEqual(p.done, [[oath, { isReplay: false }]]);
  assert.equal(p.grant.length, 0);
  assert.equal(p.sounds.includes('victoryFanfare'), false);
  choose('开心返回');
  assert.equal(p.book.length, 1);
});

test('a replay without an epilogue reaches the next preview, with no duplicate on repeated skips', t => {
  const episode = { ...episodes[31], battleHook: gym.battleHook, postBattleDialogue: [] };
  const p = play(t, episode, { replayMode: true, initialPhase: 'battle' });
  choose('跳过对战');
  assert.equal(phase(), 'reward');
  click('.story-gh-clear-btn-azure');
  assert.deepEqual(p.next, [[preview, 'preview']]);
  assert.equal(p.grant.length, 0);
  choose('退出');
  assert.equal(p.close.length, 1);
});

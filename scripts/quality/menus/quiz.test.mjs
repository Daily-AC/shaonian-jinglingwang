import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, one } from '../dom.mjs';
import { button, choose, findButton, fresh, game, quota, text, tick } from './kit.mjs';
import { readyQuota } from './quota.mjs';
import { QuizModal, MuseumModal } from '../../../src/components/QuizAndMuseumModals.tsx';
import { QUIZ_QUESTIONS as questions, MUSEUM_ARCHIVE as archive } from '../../../src/data/world.ts';

const buttonFor = option => {
  const item = all('button').find(b => b.textContent.trim().endsWith(option));
  assert.ok(item, 'Missing quiz option ' + option);
  return item;
};
function prepare(t, before = fresh(), limits) {
  t.mock.method(Math, 'random', () => 0.5);
  const p = game(t, before);
  p.render = p.open(QuizModal, { quota: limits });
  return p;
}
function answer(q, correct) {
  assert.ok(document.body.textContent.includes(q.question), q.id);
  const index = (q.answerIndex + Number(!correct)) % q.options.length;
  click(buttonFor(q.options[index]));
  for (const opt of q.options) assert.equal(buttonFor(opt).disabled, true);
  assert.ok(text().includes(q.explanation));
  if (correct) assert.ok(text().includes('回答正确'));
  else assert.ok(text().includes('正确答案是 ' + 'ABCD'[q.answerIndex]));
}
function round(correct, q = questions.slice(0,5)) {
  for (const [index, item] of q.entries()) {
    answer(item, index < correct);
    if (index < q.length - 1) choose('下一题');
  }
}

test('three perfect guest rounds exhaust the daily limit, show fifteen distinct questions and grant one prize per round', t => {
  const original = fresh();
  delete original.items.quality_capsule;
  delete original.items.ball_ultra;
  const p = prepare(t, original);
  for (let n = 1; n <= 3; n++) {
    round(5, questions.slice((n - 1) * 5, n * 5));
    assert.equal(p.changes, n - 1);
    choose('领取本轮奖励');
    assert.equal(p.save.pearls, original.pearls + 15000 * n);
    assert.equal(p.save.items.quality_capsule, n);
    assert.equal(p.save.items.ball_ultra, 2 * n);
    assert.equal(p.save.flags.quizRoundsUsed, n);
    assert.equal(p.save.flags.quizRoundsDay, original.daily.dateKey);
    assert.deepEqual(p.save.daily.quizAnsweredIds, questions.slice(0, n * 5).map(q => q.id));
    assert.ok(text().includes('满分额外奖'));
    assert.ok(p.toasts.at(-1).includes('品质胶囊'));
    if (n < 3) choose('再来一轮');
  }
  assert.equal(button('今日次数已用完').disabled, true);
  click(button('今日次数已用完'));assert.equal(p.changes, 3);
  choose('返回冒险');
  assert.equal(p.events.at(-1)[0], 'close');
});

for (const correct of [0, 2, 4]) {
  test('quiz records only correct answers when the score is ' + correct + '/5', t => {
    const original = fresh();
    original.flags.quizRoundsDay = 'previous-day';
    original.flags.quizRoundsUsed = 3;
    original.daily.quizAnsweredIds = [questions[0].id];
    const p = prepare(t, original, quota('guest'));
    round(correct, questions.slice(1,6));
    assert.equal(p.save.pearls, original.pearls);
    choose('领取本轮奖励');
    assert.equal(p.save.pearls, original.pearls + correct * 3000);
    assert.equal(p.save.flags.quizRoundsUsed, 1);
    assert.deepEqual(p.save.items, original.items);
    assert.deepEqual(p.save.daily.quizAnsweredIds, questions.slice(0, correct + 1).map(q => q.id));
    assert.ok(!text().includes('满分额外奖'));
    assert.equal(p.changes, 1);
    assert.ok(p.toasts.at(-1).includes(correct ? '答对 ' + correct + ' 题' : '下次'));
  });
}

test('a stale allowance cannot award pearls, and a successful retry spends one online round only once', async t => {
  const consumed = [];
  const gate = Promise.withResolvers();
  const ready = readyQuota({ quiz_round: 1 }, { consume: (...args) => { consumed.push(args); return gate.promise; } });
  const original = fresh();
  const p = prepare(t, original, ready);
  round(5);
  p.render({ quota: quota('offline') });
  assert.ok(one('.flash-btn-primary').disabled);
  p.render({ quota: readyQuota({ quiz_round: 0 }) });
  assert.ok(button('今日次数已用完').disabled);
  assert.equal(consumed.length, 0);
  p.render({ quota: ready });
  choose('领取本轮奖励');
  assert.ok(button('结算奖励中…').disabled);
  click(button('结算奖励中…'));
  assert.deepEqual(consumed, [['quiz_round',1]]);
  assert.equal(p.changes, 0);
  await act(async () => { gate.resolve(null); });
  assert.equal(p.changes, 0);
  assert.ok(p.toasts.at(-1).includes('今日博士问答次数已用完'));
  p.render({ quota: readyQuota({ quiz_round: null }, { consume: async (...args) => { consumed.push(args); return { ok: true }; } }) });
  choose('领取本轮奖励');await tick();
  assert.deepEqual(consumed, [['quiz_round',1],['quiz_round',1]]);
  assert.equal(p.changes, 1);
  assert.equal(p.save.pearls, original.pearls + 15000);
  assert.equal(p.save.items.quality_capsule, (original.items.quality_capsule ?? 0) + 1);
});

test('before the first answer the offline, loading and exhausted screens can retry or return safely', async t => {
  const gate = Promise.withResolvers();
  const p = prepare(t, fresh(), quota('offline', { refresh: () => gate.promise }));
  choose('重新读取次数');
  assert.ok(button('重试中…').disabled);
  await act(async () => { gate.resolve(); });
  assert.ok(!button('重新读取次数').disabled);
  for (const state of [quota('idle'), quota('loading'), quota('ready'), readyQuota({ quiz_round: 0 })]) {
    p.render({ quota: state });
    assert.ok(!text().includes(questions[0].question));
    assert.equal(p.changes, 0);
  }
  choose('返回冒险');
  assert.equal(p.events.at(-1)[0], 'close');
});

test('the museum tabs preserve the actual local material and the optional replay action', t => {
  const p = game(t, fresh());
  const update = p.open(MuseumModal, { onReplayPrologue: p.action('replay') });
  assert.ok(text().includes(archive.openingQuote));
  choose('大事记');
  for (const item of archive.timeline) {
    assert.ok(document.body.textContent.includes(item.date));
    assert.ok(document.body.textContent.includes(item.title));
  }
  choose('社区摘录');
  for (const m of archive.memories) assert.ok(document.body.textContent.includes(m.quote));
  choose('趣闻小记');
  assert.ok(one('.sn-tab.active').textContent.includes('趣闻小记'));
  choose('重温序章');
  assert.deepEqual(p.events.at(-1), ['replay']);
  update({ onReplayPrologue: undefined, initialTab: 'timeline' });
  assert.equal(findButton('重温序章'), undefined);
  assert.ok(one('.sn-tab.active').textContent.includes('大事记'));
  choose('致训练师的信');
  assert.ok(text().includes(archive.openingQuote));
  assert.equal(p.changes, 0);
});

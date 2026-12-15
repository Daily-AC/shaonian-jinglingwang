import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, label, mount, one } from '../dom.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { STORY_CHAPTERS as chapters, STORY_EPISODES as episodes } from '../../../src/data/storyEpisodes.ts';
import { createInitialStoryProgress } from '../../../src/engine/storyProgress.ts';
import { StoryLogModal } from '../../../src/features/story/StoryLogModal.tsx';

const cards = () => all('[data-episode-id]').map(e => e.dataset.episodeId);
const open = id => click(one('[data-episode-id="' + id + '"] .story-gh-card-btn'));
const tab = chapter => click(all('.story-gh-tabs-strip button')[chapter]);
const select = value => click(label(value, one('.story-gh-arc-pills')));
function book(t, completed = [], overrides = {}) {
  const progress = { ...createInitialStoryProgress('2025-04-05T00:00:00.000Z'),
    completedEpisodeIds: completed.map(e => e.id), claimedRewardEpisodeIds: completed.map(e => e.id) };
  const sounds = [], opened = [], selected = [];
  t.mock.method(audio, 'playSfx', s => sounds.push(s));
  const update = mount(StoryLogModal, { progress,
    onClose() {}, onOpenEpisode: (ep, mode) => opened.push([ep.id, mode]),
    onSelectChapter: chapter => selected.push(chapter), ...overrides });
  return { opened, selected, update, sounds };
}

test('a new trainer can play the first scene only but can read future previews without unlocking them', t => {
  const { opened, selected } = book(t);
  assert.deepEqual(cards(), ['ep-01', 'ep-02']);
  const locked = one('[data-episode-id=ep-02] button');
  assert.ok(locked.disabled && locked.title.includes(episodes[0].title));
  click(locked);
  assert.deepEqual(opened, []);
  assert.equal(one('[data-episode-id=ep-02] .story-gh-card-btn').textContent.trim(), '未解锁');
  open('ep-01');
  tab(4);
  open('ep-33');
  assert.deepEqual(opened, [['ep-01', 'play'], ['ep-33', 'preview']]);
  click('.story-gh-hero-cta');
  assert.deepEqual(selected, [4, 0]);
  assert.deepEqual(opened.at(-1), ['ep-01', 'play']);
});

test('every chapter lists exactly the published episodes, preserving IDs and full titles behind short teasers', t => {
  const { opened, selected, sounds } = book(t, episodes.filter(e => e.playable));
  for (const { chapter } of chapters) {
    tab(chapter);
    const rows = episodes.filter(e => e.chapter === chapter);
    assert.deepEqual(cards(), rows.map(e => e.id));
    for (const ep of rows) {
      const row = one('[data-episode-id="' + ep.id + '"]');
      assert.equal(row.querySelector('.story-gh-card-title').title, ep.title);
      const teaser = row.querySelector('.story-gh-card-summary');
      assert.equal(teaser.title, ep.summary);
      const copy = teaser.textContent.trim();
      assert.ok(copy.length > 0 && copy.replace(/…$/, '').length <= 26);
      assert.ok(ep.summary.replace(/\s+/g, ' ').trim().startsWith(copy.replace(/…$/, '')));
      open(ep.id);
      assert.deepEqual(opened.at(-1), [ep.id, ep.playable ? 'replay' : 'preview']);
    }
  }
  assert.equal(opened.length, 90);
  assert.equal(sounds.filter(s => s === 'pageFlip').length, chapters.length - 1);
  assert.deepEqual(selected, chapters.map(c => c.chapter));
  assert.ok(one('.story-gh-hero-cta').textContent.includes('从头重温'));
  click('.story-gh-hero-cta');
  assert.deepEqual(opened.at(-1), ['ep-01', 'replay']);
});

test('a faction filter moves to the first matching chapter and an empty filtered page has a way back', t => {
  const { selected, update } = book(t, [episodes[0]]);
  open('ep-01'); open('ep-02');
  select('传说');
  assert.equal(selected.at(-1), 2);
  assert.deepEqual(cards(), episodes.filter(e => e.arc === '传说' && e.chapter === 2).map(e => e.id));
  assert.equal(label('传说').getAttribute('aria-pressed'), 'true');
  tab(0);
  assert.deepEqual(cards(), []);
  click('.story-gh-empty-wrap button');
  assert.deepEqual(cards(), ['ep-01', 'ep-02']);
  select('极英团');
  assert.equal(selected.at(-1), 3);
  select('光照会');
  assert.deepEqual(cards(), episodes.filter(e => e.arc === '光照会' && e.chapter === 3).map(e => e.id));
  select('全部');
  update({ initialChapter: 7 }); assert.equal(cards().length, 10);
  update({ initialChapter: 999 }); assert.deepEqual(cards(), ['ep-01', 'ep-02']);
});

test('a failed chapter illustration is replaced or hidden, then retried on the next page', t => {
  book(t, [], { initialChapter: 3, onSelectChapter: undefined });
  const hero = '.story-gh-hero-img';
  const old = one(hero).getAttribute('src');
  for (let i = 0; i < 3 && all(hero).length; i++) act(() => { one(hero).dispatchEvent(new Event('error')); });
  assert.equal(all(hero).length, 0);
  tab(4);
  assert.notEqual(one(hero).getAttribute('src'), old);
});

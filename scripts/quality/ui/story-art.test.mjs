import assert from 'node:assert/strict';
import test from 'node:test';
import { act, all, mount, one } from '../dom.mjs';
import { MAPS } from '../../../src/data/world.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import {
  STORY_PROLOGUE_ART, STORY_CH1_ART, getChapterBannerImage, getEpisodeBackdropImage,
  getStoryStageBackdrop, getBattleKindLabel, StorySpriteThumb, getSpeciesDisplayName,
  getSpeciesTypes, formatStoryItemName,
} from '../../../src/features/story/storyVisuals.tsx';

test('unknown chapters and lost scenery always have a readable backdrop', () => {
  assert.equal(getChapterBannerImage(-3), STORY_PROLOGUE_ART);
  assert.equal(getChapterBannerImage(400), STORY_CH1_ART);
  assert.equal(getEpisodeBackdropImage({ chapter: 4, mapId: 'home' }), MAPS.home.bgImage);
  assert.equal(getEpisodeBackdropImage({ chapter: 4, mapId: 'removed' }), getChapterBannerImage(4));
  assert.equal(getEpisodeBackdropImage({ chapter: 404 }), STORY_CH1_ART);
  const layers = ['home','eco_ice','gym_forest','gym_steel','shenshou'].map(k => getStoryStageBackdrop('光照会', k));
  assert.equal(new Set(layers).size, 5);
  assert.equal(layers[2], getStoryStageBackdrop('光照会', 'eco_bamboo'));
  assert.equal(layers[4], getStoryStageBackdrop('传说', 'eco_ice'));
  assert.ok(!layers.includes(getStoryStageBackdrop('极英团', 'home')));
  assert.deepEqual(layers.map(layer => layer.match(/\d+%/g)), [48, 58, 54, 54, 52].map(mid => ['0%', mid + '%', '100%']));
  assert.ok(layers.every(layer => layer.startsWith('linear-gradient(180deg,') && layer.match(/#[0-9A-F]{6}/g)?.length === 3));
});

test('story labels distinguish wild encounters, sparring, stronger foes and badge matches', () => {
  assert.deepEqual(['wild','rival','boss','gym'].map(getBattleKindLabel),
    ['野外精灵切磋','伙伴切磋对战','强敌试炼对决','道馆正式考核']);
  assert.equal(getSpeciesDisplayName('huoxintu'), '火芯兔');
  assert.equal(getSpeciesTypes('huoxintu'), SPECIES.huoxintu.types.join('/'));
  assert.equal(getSpeciesDisplayName('lost'), 'lost');
  assert.equal(getSpeciesTypes('lost'), '');
  assert.equal(formatStoryItemName('测试恢复药和恢复'), '测试体力回复药和回复');
});

test('a broken thumbnail becomes a ball, and the next guest gets a fresh image and label', () => {
  const update = mount(StorySpriteThumb, { speciesId: 'lost' });
  assert.equal(one('img').alt, 'lost');
  act(() => { one('img').dispatchEvent(new Event('error')); });
  assert.equal(all('img').length, 0);
  assert.ok(one('svg'));
  update({ speciesId: 'huoxintu', size: 43, isShiny: true });
  const img = one('img');
  assert.equal(img.alt, '火芯兔');
  assert.equal(img.width, 43);
  assert.match(img.style.filter, /saturate/);
  update({ isShiny: false });
  assert.ok(!one('img').style.filter.includes('saturate'));
});

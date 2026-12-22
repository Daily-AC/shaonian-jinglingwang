import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import * as dex from '../../../src/data/fullDexArchive.ts';
import * as skills from '../../../src/data/skills.ts';
import * as splash from '../../../src/data/splashPsdManifest.ts';
import * as sprites from '../../../src/data/sprites.ts';
import * as v3 from '../../../src/data/spritesV3Imported.ts';
import * as story from '../../../src/data/storyEpisodes.ts';
import * as types from '../../../src/data/typeChart.ts';
import * as world from '../../../src/data/world.ts';
import { HARBOR_SCENE, SHANBEI_SCENE, WINDMILL_ARENA, battleBackdrop } from '../../../src/data/scenery.ts';

const { ALL_TYPES, TYPE_MATRIX, getTypeEffectiveness, isImmuneToStatus } = types;
const { ALL_SPECIES, SPECIES, getSpecies } = sprites;
const { ALL_SKILLS, SKILLS, getSkill } = skills;
const { ALL_MAPS, MAPS, ITEMS } = world;
const { STORY_EPISODES, STORY_CHAPTERS } = story;
const old = JSON.parse(readFileSync(new URL('catalog.json', import.meta.url), 'utf8'));

// Runtime table contents, never the source text. The baseline is 5b36760,
// with the restored shanbei layout checked by the explicit assertions below.
// A change to one table requires reviewing its actual content and consumers.
test('existing saves keep the same species, learnsets, rewards, story and map rules', () => {
  for (const [group, expected] of Object.entries(old)) {
    const data = { dex, skills, splash, sprites, v3, story, types, world }[group];
    for (const [name, reference] of Object.entries(expected)) {
      const items = data[name];
      const payload = JSON.stringify(items instanceof Set ? [...items] : items);
      assert.equal(createHash('sha256').update(payload).digest('hex'), reference, group + '.' + name);
    }
  }
});

test('every catalog entry resolves through its public index without ID collisions', () => {
  for (const [list, index, exactIndexSize] of [
    [ALL_SPECIES, SPECIES, 206], [ALL_SKILLS, SKILLS, 217], [ALL_MAPS, MAPS, 34],
    [world.ALL_ITEMS, ITEMS, world.ALL_ITEMS.length], [world.ALL_GYMS, world.GYMS, 13],
    [world.CHARMS, world.CHARMS_BY_ID, world.CHARMS.length], [world.COSTUMES, world.COSTUMES_BY_ID, world.COSTUMES.length],
    [dex.FULL_DEX_ARCHIVE, dex.FULL_DEX_BY_ID, dex.FULL_DEX_ARCHIVE.length], [STORY_EPISODES, story.STORY_EPISODE_BY_ID, STORY_EPISODES.length],
  ]) {
    assert.equal(Object.keys(index).length, exactIndexSize);
    for (const row of list) assert.equal(index[row.id], row);
  }
  assert.equal(dex.FULL_DEX_TOTAL, 462);
  assert.equal(ALL_SPECIES.length, 166);
  assert.equal(ALL_SKILLS.length, 145);
  for (const row of dex.FULL_DEX_ARCHIVE) {
    if (row.playableKey) assert.ok(Object.hasOwn(SPECIES, row.playableKey));
  }
});

test('every battle participant can be drawn and learn actual moves', () => {
  for (const species of ALL_SPECIES) {
    const id = species.id;
    assert.equal(getSpecies(id), species);
    if (species.evolvesTo) assert.ok(Object.hasOwn(SPECIES, species.evolvesTo));
    assert.ok(species.learnset.length > 0);
    for (const { skillId } of species.learnset) assert.ok(Object.hasOwn(SKILLS, skillId));
    assert.ok(Object.values(species.baseStats).every(n => n > 0));
    const prefix = './assets/sprites/' + species.spriteKey;
    assert.equal(sprites.getSpriteAssetPath(id), prefix + '.png');
    assert.equal(sprites.getSpriteAssetPath(id, true), prefix + (species.hasShinyAsset ? '_shiny.png' : '.png'));
    assert.equal(sprites.getSpriteShinyFilter(id, false), undefined);
    const tint = species.shinyTintFilter ?? 'hue-rotate(180deg) saturate(1.3) brightness(1.06)';
    assert.equal(sprites.getSpriteShinyFilter(id, true, true), tint);
    assert.equal(sprites.getSpriteShinyFilter(id, true), species.hasShinyAsset ? undefined : tint);
    for (const shiny of [true, false]) {
      const main = sprites.getSpriteAssetPath(id, shiny);
      const hurt = sprites.getHurtSpriteAssetPath(id, shiny);
      assert.ok(existsSync('public/' + main), main);
      if (hurt) assert.ok(existsSync('public/' + hurt), hurt);
    }
  }
  assert.equal(sprites.getHurtSpriteAssetPath('huobaotu'), './assets/sprites/huobaotu_hurt.png');
  assert.equal(sprites.getHurtSpriteAssetPath('huobaotu', true), './assets/sprites/huobaotu_shiny_hurt.png');
  assert.equal(sprites.getHurtSpriteAssetPath('huoxintu', true), './assets/sprites/huoxintu_hurt.png');
  assert.equal(sprites.getHurtSpriteAssetPath('baibaicao'), null);
  for (const skill of ALL_SKILLS) {
    assert.equal(getSkill(skill.id), skill);
    assert.ok(skill.pp > 0);
    assert.ok(ALL_TYPES.includes(skill.type));
  }
  for (const kind of ALL_TYPES) {
    assert.deepEqual(skills.getSkillsByType(kind), ALL_SKILLS.filter(s => s.type === kind));
  }
});

test('an incomplete catalog falls back once and gives a clear error when empty', () => {
  for (const [table, rows, name, get, description] of [
    [SPECIES, ALL_SPECIES, 'huoxintu', getSpecies, 'species'],
    [SKILLS, ALL_SKILLS, 'zhuangji', getSkill, 'skill'],
    [world.NATURES, world.BASIC_NATURES_12, '平常', world.getNature, 'nature'],
  ]) {
    const row = table[name];
    const first = rows[0];
    const key = 'no-such-record';
    assert.equal(get(key), row);
    try {
      delete table[name];
      assert.equal(get(key), first);
      rows[0] = undefined;
      assert.throws(() => get(key), { message: 'Missing ' + description + ' fallback for ' + key });
    } finally {
      rows[0] = first;
      table[name] = row;
    }
  }
  for (const entry of Object.values(world.NATURES)) assert.equal(world.getNature(entry.name), entry);
});

test('all single and dual types agree on damage, immunities and hint priority', () => {
  const labels = new Map([
    [0, ['immune', '攻击无效（固定 1 伤）']], [0.25, ['weak', '效果极微弱']],
    [0.5, ['weak', '效果微弱']], [1, ['normal', '']], [2, ['strong', '效果拔群']],
    [4, ['strong', '超级克制！4× 效果拔群']],
  ]);
  assert.deepEqual(types.getBestCounterTypes(undefined), []);
  assert.deepEqual(types.getBestCounterTypes([]), []);
  assert.equal(ALL_TYPES.length, 17);
  for (const first of ALL_TYPES) {
    for (const second of [undefined, ...ALL_TYPES]) {
      const defending = second ? [first, second] : [first];
      const scores = [];
      for (const attack of ALL_TYPES) {
        const mult = TYPE_MATRIX[attack][first] * (second ? TYPE_MATRIX[attack][second] : 1);
        const [tag, label] = labels.get(mult);
        assert.deepEqual(getTypeEffectiveness(attack, defending), { mult, immune: !mult, tag, label });
        if (mult > 1) scores.push({ attack, mult });
      }
      assert.deepEqual(types.getBestCounterTypes(defending),
        scores.sort((a, b) => b.mult - a.mult).map(s => s.attack));
      const immunities = {
        burn: defending.includes('火'), freeze: defending.includes('冰'),
        leech: defending.includes('草'), poison: defending.some(t => ['钢', '毒'].includes(t)),
        mad: defending.includes('鬼') && defending.includes('火'), none: false, stun: false,
      };
      for (const [condition, expected] of Object.entries(immunities)) {
        assert.equal(isImmuneToStatus(defending, condition), expected);
      }
    }
  }
});

test('the first 32 episodes form a playable prefix and preview chapters retain continuity', () => {
  assert.equal(story.STORY_TOTAL_EPISODES, 90);
  assert.equal(story.STORY_TOTAL_BADGES, 24);
  assert.equal(story.STORY_PLAYABLE_EPISODES, 32);
  assert.equal(STORY_EPISODES.length, 90);
  assert.equal(story.getStoryEpisode('missing'), undefined);
  assert.equal(story.getStoryChapterEpisodes(0)[0].code, 'intro');
  assert.deepEqual(story.getStoryChapterEpisodes(-1), []);
  for (const chapter of STORY_CHAPTERS) {
    const seq = story.getStoryChapterEpisodes(chapter.chapter);
    assert.equal(story.STORY_CHAPTER_BY_NUMBER[chapter.chapter], chapter);
    assert.ok(seq.length > 0);
    assert.deepEqual(seq, STORY_EPISODES.filter(e => e.chapter === chapter.chapter));
  }
  for (const [i, ep] of STORY_EPISODES.entries()) {
    assert.equal(ep.seq, i + 1);
    assert.equal(ep.playable, i < 32);
    assert.equal(story.getStoryEpisode(ep.id), ep);
    if (i) assert.equal(ep.prevEpisodeId, STORY_EPISODES[i - 1].id);
    if (ep.playable) assert.ok(Object.hasOwn(MAPS, ep.mapId));
    for (const item of ep.reward?.items ?? []) assert.ok(Object.hasOwn(ITEMS, item.itemId));
  }
});

test('outdoor encounters and exits resolve, with shanbei original layout and arena at their approved locations', () => {
  for (const map of ALL_MAPS) {
    assert.ok(existsSync('public/' + map.bgImage));
    for (const exit of map.portals) assert.ok(Object.hasOwn(MAPS, exit.targetMap));
    for (const spawn of map.wildSpawns) {
      assert.ok(Object.hasOwn(SPECIES, spawn.speciesId));
      assert.ok(spawn.minLevel <= spawn.maxLevel);
    }
  }
  assert.equal(SHANBEI_SCENE, './assets/maps/map_shanbei.jpg');
  assert.equal(HARBOR_SCENE, SHANBEI_SCENE);
  assert.equal(MAPS.shanbei.bgImage, SHANBEI_SCENE);
  assert.equal(WINDMILL_ARENA, './assets/maps/battle_route11_windmill.75d54a7f.jpg');
  const gate = MAPS.shanbei.portals.find(s => s.id === 'p_sb_to_bc');
  assert.deepEqual([gate.x, gate.y, gate.targetMap], [420, 298, 'battle_center']);
  for (const [id, position] of [
    ['egg_sb_heal_machine', [138, 292, 68, 84]],
    ['egg_sb_pink_car', [280, 218, 94, 98]],
  ]) {
    const item = MAPS.shanbei.easterEggs.find(s => s.id === id);
    assert.deepEqual([item.x, item.y, item.w, item.h], position);
  }
  for (const file of ['map_route11.jpg', './assets/maps/map_route11_ghibli.jpg', '/MAP_ROUTE11.JPG']) {
    assert.equal(battleBackdrop(file), WINDMILL_ARENA);
  }
  for (const file of ['', 'map_route11.jpg.tmp', 'fake_map_route11.jpg', SHANBEI_SCENE, 'map_route11A.jpg']) {
    assert.equal(battleBackdrop(file), file);
  }
});

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { mount, one, all } from '../dom.mjs';
import { game } from '../menus/kit.mjs';
import { DialogueOverlay } from '../../../src/components/DialogueOverlay.tsx';
import { STORY_EPISODES } from '../../../src/data/storyEpisodes.ts';
import { GYMS, MAIN_QUESTS, MAPS } from '../../../src/data/world.ts';
import { getSpriteAssetPath } from '../../../src/data/sprites.ts';
import { getNpcAssetPath } from '../../../src/utils/npcAssetPath.ts';
import {
  resolveEpisodeCoStarPortrait,
  resolveEpisodeLeadPortrait,
  resolveStoryPortrait,
} from '../../../src/v2/overworld/storyRuntime.ts';

/**
 * Canonical mapping from named speakers who have real portrait assets on disk
 * to their exact `npcKey`. Keep in sync with `public/assets/npcs/` and `src/utils/npcAssetPath.ts`.
 */
const ILLUSTRATED_SPEAKER_NPC_KEYS = Object.freeze({
  你: 'player',
  主角: 'player',
  小武: 'xiaowu',
  莫老师: 'mo',
  艾米丽: 'emily',
  吉格斯: 'jiggs',
  希莉娅: 'celia',
  张博士: 'drzhang',
  'J 博士': 'drj',
  比尔: 'bill',
  尼古拉: 'nicola',
  马克: 'mark',
  西恩: 'sean',
  阿伦: 'allen',
  珍妮: 'jenny',
  罗克: 'rock',
  翎: 'gym_ling',
  珊瑚: 'gym_shanhu',
  橙子: 'gym_chengzi',
  小震: 'gym_xiaozhen',
  阿彻: 'gym_ache',
  麦克: 'gym_maike',
  木目子: 'gym_mumuzi',
  欧若拉: 'gym_ourola',
});

/** Known battleHook opponentName -> expected npcKey for illustrated trainers/gym leaders. */
const ILLUSTRATED_OPPONENT_NPC_KEYS = Object.freeze({
  莫老师: 'mo',
  艾米丽: 'emily',
  吉格斯: 'jiggs',
  希莉娅: 'celia',
  西恩教官: 'sean',
  'J 博士': 'drj',
  珍妮的镜像幻象: 'jenny',
  翎: 'gym_ling',
  马克教官: 'mark',
  珊瑚船长: 'gym_shanhu',
  阿伦教官: 'allen',
  橙子: 'gym_chengzi',
  罗克教官: 'rock',
  小震: 'gym_xiaozhen',
  阿彻: 'gym_ache',
  麦克: 'gym_maike',
  木目子: 'gym_mumuzi',
  欧若拉: 'gym_ourola',
  尼古拉: 'nicola',
});

/** Named characters that currently have no dedicated portrait asset on disk (must NOT be misattributed). */
const UNILLUSTRATED_SPEAKERS = new Set([
  '妮欧娜',
  '阿凯',
  '詹姆斯',
  '莫里克',
  '提利昂',
  '神秘蒙面人',
  '小乔',
  '阿痕',
  '阿南',
  '神秘老人',
  '六代目',
  '诺亚',
]);

function assetExistsOnDisk(canonicalPath) {
  const rel = canonicalPath.replace(/^\.\//, '');
  return existsSync(path.join('public', rel));
}

function collectDialogueLines() {
  const collected = [];
  const visit = (source, lines) => {
    if (!Array.isArray(lines)) return;
    lines.forEach((line, idx) => {
      const loc = `${source}[${idx}]`;
      collected.push({ loc, line });
      if (Array.isArray(line.choices)) {
        line.choices.forEach((choice, ci) => {
          if (Array.isArray(choice.replyLines)) {
            visit(`${loc}.choices[${ci}].replyLines`, choice.replyLines);
          }
        });
      }
    });
  };

  for (const ep of STORY_EPISODES) {
    visit(`story:${ep.id}.dialogue`, ep.dialogue);
    visit(`story:${ep.id}.postBattleDialogue`, ep.postBattleDialogue);
  }
  for (const quest of MAIN_QUESTS) {
    visit(`quest:${quest.id}.introDialogue`, quest.introDialogue);
    visit(`quest:${quest.id}.completeDialogue`, quest.completeDialogue);
  }
  for (const gym of Object.values(GYMS)) {
    visit(`gym:${gym.id}.introLines`, gym.introLines);
    visit(`gym:${gym.id}.victoryLines`, gym.victoryLines);
    visit(`gym:${gym.id}.defeatLines`, gym.defeatLines);
  }
  for (const [mapId, mapDef] of Object.entries(MAPS)) {
    for (const npc of mapDef.npcs) {
      visit(`map:${mapId}.npc:${npc.id}.lines`, npc.lines);
    }
  }
  return collected;
}

test('every populated npcKey across stories, quests, gyms and maps resolves to a real image file on disk', () => {
  const missingAssets = [];
  const checkKey = (loc, npcKey) => {
    if (!npcKey || npcKey === 'player' || npcKey === 'narrator') return;
    const canonical = getNpcAssetPath(npcKey);
    if (!assetExistsOnDisk(canonical)) {
      missingAssets.push(`${loc}: npcKey="${npcKey}" -> ${canonical}`);
    }
  };

  for (const { loc, line } of collectDialogueLines()) {
    checkKey(loc, line.npcKey);
  }
  for (const ep of STORY_EPISODES) {
    if (ep.battleHook?.npcKey) {
      checkKey(`story:${ep.id}.battleHook`, ep.battleHook.npcKey);
    }
  }
  for (const gym of Object.values(GYMS)) {
    checkKey(`gym:${gym.id}`, gym.npcKey);
  }
  for (const [mapId, mapDef] of Object.entries(MAPS)) {
    for (const npc of mapDef.npcs) {
      checkKey(`map:${mapId}.npc:${npc.id}`, npc.npcKey);
    }
    for (const ds of mapDef.displaySprites ?? []) {
      const spritePath = getSpriteAssetPath(ds.speciesId, Boolean(ds.isShiny));
      if (!assetExistsOnDisk(spritePath)) {
        missingAssets.push(`map:${mapId}.displaySprite:${ds.id}: ${spritePath}`);
      }
    }
  }

  assert.deepEqual(missingAssets, [], `Found npcKey/sprite references missing on disk:\n${missingAssets.join('\n')}`);
});

test('no dialogue line or story battleHook for an illustrated NPC/gym leader omits or mismatches npcKey', () => {
  const violations = [];

  for (const { loc, line } of collectDialogueLines()) {
    const speaker = (line.speaker ?? '').trim();
    if (speaker === '旁白') {
      if (line.npcKey && line.npcKey !== 'narrator') {
        violations.push(`${loc}: narrator line has unexpected npcKey="${line.npcKey}"`);
      }
      continue;
    }

    const expected = ILLUSTRATED_SPEAKER_NPC_KEYS[speaker];
    if (expected) {
      if (line.npcKey !== expected) {
        violations.push(`${loc}: speaker="${speaker}" expected npcKey="${expected}", got "${line.npcKey ?? 'undefined'}"`);
      }
    } else if (UNILLUSTRATED_SPEAKERS.has(speaker)) {
      if (line.npcKey !== undefined) {
        violations.push(`${loc}: unillustrated speaker="${speaker}" must not borrow npcKey="${line.npcKey}"`);
      }
    }
  }

  for (const ep of STORY_EPISODES) {
    const hook = ep.battleHook;
    if (!hook) continue;
    const expected = ILLUSTRATED_OPPONENT_NPC_KEYS[hook.opponentName];
    if (expected && hook.npcKey !== expected) {
      violations.push(
        `story:${ep.id}.battleHook: opponent="${hook.opponentName}" expected npcKey="${expected}", got "${hook.npcKey ?? 'undefined'}"`,
      );
    }
  }

  assert.deepEqual(violations, [], `Dialogue/battleHook portrait attribution violations:\n${violations.join('\n')}`);
});

test('newly wired gym leader story episodes resolve lead, co-star and battleHook portraits cleanly', () => {
  const expectedGymEpisodes = [
    ['ep-10', './assets/npcs/gym_ling.png'],
    ['ep-12', './assets/npcs/gym_shanhu.png'],
    ['ep-14', './assets/npcs/gym_chengzi.png'],
    ['ep-16', './assets/npcs/gym_xiaozhen.png'],
    ['ep-18', './assets/npcs/gym_ache.png'],
    ['ep-20', './assets/npcs/gym_maike.png'],
    ['ep-22', './assets/npcs/gym_mumuzi.png'],
    ['ep-23', './assets/npcs/gym_mumuzi.png'],
    ['ep-24', './assets/npcs/gym_mumuzi.png'],
    ['ep-28', './assets/npcs/gym_maike.png'],
    ['ep-30', './assets/npcs/gym_shanhu.png'],
    ['ep-31', './assets/npcs/jiggs.png'],
    ['ep-32', './assets/npcs/gym_ache.png'],
    ['ep-63', './assets/npcs/gym_ourola.png'],
  ];

  const byId = new Map(STORY_EPISODES.map((ep) => [ep.id, ep]));
  for (const [epId, expectedPath] of expectedGymEpisodes) {
    const ep = byId.get(epId);
    assert.ok(ep, `missing episode ${epId}`);
    assert.equal(resolveEpisodeLeadPortrait(ep, 'boy'), expectedPath, `${epId} lead portrait`);
    assert.equal(resolveEpisodeCoStarPortrait(ep), expectedPath, `${epId} co-star portrait`);
    assert.ok(assetExistsOnDisk(expectedPath), `missing file for ${expectedPath}`);
  }

  const ep64 = byId.get('ep-64');
  assert.ok(ep64?.battleHook?.npcKey === 'gym_ourola');
  assert.equal(resolveStoryPortrait(ep64.battleHook.npcKey, 'boy'), './assets/npcs/gym_ourola.png');
});

test('DialogueOverlay renders portraitOverridePath for legendary sprite dialogues even when npcKey is narrator', (t) => {
  game(t);
  const spritePath = getSpriteAssetPath('xialulu', false);
  assert.ok(assetExistsOnDisk(spritePath));
  mount(DialogueOverlay, {
    lines: [
      {
        speaker: '神兽 · 夏鲁鲁',
        speakerTitle: '传说精灵',
        npcKey: 'narrator',
        text: '【夏鲁鲁】静静悬浮在神兽祭坛上空！',
      },
    ],
    portraitOverridePath: spritePath,
    onComplete: () => {},
  });
  const portrait = one('[data-testid="v2-dlg-portrait"]');
  assert.ok(portrait.src.endsWith('/assets/sprites/xialulu.png'), `unexpected portrait src: ${portrait.src}`);
  assert.equal(all('[data-testid="v2-dlg-player"]').length, 1);
});

test('island & world-map gym portrait views resolve NPC assets through getNpcAssetPath', () => {
  for (const rel of [
    'src/components/v2hosts/IslandHost.tsx',
    'src/v2/screens/worldMapData.ts',
    'src/v2/island/IslandChart.tsx',
  ]) {
    const src = readFileSync(rel, 'utf8');
    assert.ok(src.includes('getNpcAssetPath'), `${rel} must use getNpcAssetPath`);
    assert.equal(/['"`]\.\/assets\/npcs\/['"`]\s*\+\s*gym\.npcKey/.test(src), false, `${rel} must not concat raw npc path`);
    assert.equal(/\.\/assets\/npcs\/\$\{gym\.npcKey\}/.test(src), false, `${rel} must not interpolate raw npc path`);
  }
});

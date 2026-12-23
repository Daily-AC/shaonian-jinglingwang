import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { all, mount, one } from '../dom.mjs';
import { callbacks } from '../ui/social-bridge.mjs';
import { createFreshSave } from '../../../src/engine/save.ts';
import { getMapAssetPaths } from '../../../src/engine/assetPreloader.ts';
import { MAPS } from '../../../src/data/world.ts';
import {
  resolveHeroCostumeSprite,
  resolveHeroWalkFrame,
  shouldMirrorHeroWalkFrame,
} from '../../../src/components/FlashChrome.tsx';
import { OnlineTrainerCardModal } from '../../../src/components/SocialModals.tsx';
import { WorldMapModal } from '../../../src/components/WorldMapModal.tsx';
import { computeHeroDrawRect, computeNpcDrawRect } from '../../../src/utils/heroSpriteLayout.ts';
import { getNpcAssetPath, isV2OverworldNpcSprite } from '../../../src/utils/npcAssetPath.ts';
import { getSpriteAnchor } from '../../../src/v2/runtime/spriteAnchors.ts';
import { classifyAsset } from '../../../vite.config.ts';
import { world } from './scene.mjs';

const WALK_DIMENSIONS = {
  './assets/v2/overworld/hero_boy_v2_f_idle.png': [172, 340],
  './assets/v2/overworld/hero_boy_v2_f_step1.png': [180, 340],
  './assets/v2/overworld/hero_boy_v2_f_step2.png': [166, 340],
  './assets/v2/overworld/hero_boy_v2_b_idle.png': [156, 340],
  './assets/v2/overworld/hero_boy_v2_b_step1.png': [173, 340],
  './assets/v2/overworld/hero_girl_v2_f_idle.png': [170, 340],
  './assets/v2/overworld/hero_girl_v2_f_step1.png': [189, 340],
  './assets/v2/overworld/hero_girl_v2_f_step2.png': [178, 340],
  './assets/v2/overworld/hero_girl_v2_b_idle.png': [159, 340],
  './assets/v2/overworld/hero_girl_v2_b_step1.png': [169, 340],
};

const NPC_V2_DIMENSIONS = {
  './assets/v2/overworld/npc_xiaowu_v2.png': [163, 340],
  './assets/v2/overworld/npc_jenny_v2.png': [289, 420],
};

test('resolveHeroWalkFrame maps b_step2 onto existing b_step1 with mirror flag and zero 404 risk', () => {
  for (const gender of ['boy', 'girl']) {
    const bStep1 = resolveHeroWalkFrame(gender, 'b', 'step1');
    const bStep2 = resolveHeroWalkFrame(gender, 'b', 'step2');
    assert.equal(bStep2, bStep1);
    assert.equal(bStep2.includes('b_step2'), false);
    assert.equal(shouldMirrorHeroWalkFrame('b', 'step2'), true);
    assert.equal(shouldMirrorHeroWalkFrame('b', 'step1'), false);
    assert.equal(shouldMirrorHeroWalkFrame('b', 'idle'), false);
    assert.equal(shouldMirrorHeroWalkFrame('f', 'step2'), false);

    for (const dir of ['f', 'b']) {
      for (const frame of ['idle', 'step1', 'step2']) {
        const path = resolveHeroWalkFrame(gender, dir, frame);
        assert.ok(existsSync('public/' + path), `missing asset on disk: ${path}`);
      }
    }
  }
});

test('computeHeroDrawRect preserves tight-cropped V2 walk aspect ratios, square portraits and costumes with exact feet anchors', () => {
  const drawH = 126;
  for (const [src, [w, h]] of Object.entries(WALK_DIMENSIONS)) {
    const anchor = getSpriteAnchor(src);
    const rect = computeHeroDrawRect(src, w, h, drawH);
    assert.ok(Math.abs(rect.drawW - drawH * (w / h)) < 1e-9);
    assert.equal(rect.drawH, drawH);
    assert.ok(rect.drawW < drawH * 0.6, `V2 walk frame ${src} must stay vertical, not stretched square`);
    assert.equal(rect.feetAnchorX, anchor.feetAnchor.x);
    assert.equal(rect.feetAnchorY, anchor.feetAnchor.y);
    assert.ok(Math.abs(rect.dx + rect.drawW * anchor.feetAnchor.x) < 1e-9);
    assert.ok(Math.abs(rect.dy + drawH * anchor.feetAnchor.y) < 1e-9);
  }

  for (const gender of ['boy', 'girl']) {
    const portraitSrc = resolveHeroCostumeSprite(gender, 'starter_cap');
    const portraitRect = computeHeroDrawRect(portraitSrc, 480, 480, 168);
    assert.equal(portraitRect.drawW, 168);
    assert.equal(portraitRect.drawH, 168);
    assert.equal(portraitRect.feetAnchorY, 0.9625);

    const costumeSrc = resolveHeroCostumeSprite(gender, 'cute_duck');
    const costumeAnchor = getSpriteAnchor(costumeSrc);
    const costumeRect = computeHeroDrawRect(costumeSrc, 320, 320, 134);
    assert.equal(costumeRect.drawW, 134);
    assert.equal(costumeRect.feetAnchorY, costumeAnchor.feetAnchor.y);
  }

  // Fallback to anchor dimensions when naturalWidth/naturalHeight are zero.
  const fallbackRect = computeHeroDrawRect('./assets/v2/overworld/hero_boy_v2_f_idle.png', 0, 0, 126);
  assert.ok(Math.abs(fallbackRect.drawW - 126 * (172 / 340)) < 1e-9);
});

test('WorldStage draws V2 hero walk frames at true vertical aspect ratio without requesting b_step2', (t) => {
  const b = world(t, { map: MAPS.shanbei });
  // Assign real dimensions to loaded hero images so drawImage receives real aspect ratios.
  for (const [src, img] of b.requests.entries()) {
    const dims = WALK_DIMENSIONS[src] ?? NPC_V2_DIMENSIONS[src];
    if (dims) {
      img.naturalWidth = dims[0];
      img.naturalHeight = dims[1];
    } else if (src.includes('trainer_') || src.includes('costumes/')) {
      img.naturalWidth = 480;
      img.naturalHeight = 480;
    }
  }
  b.tick();

  const girlIdlePath = './assets/v2/overworld/hero_girl_v2_f_idle.png';
  const heroCalls = b.art(girlIdlePath);
  assert.ok(heroCalls.length >= 1, 'player should render with V2 girl idle walk frame');
  const [, , , drawW, drawH] = heroCalls[0];
  assert.ok(Math.abs(drawW - drawH * (170 / 340)) < 1e-6, `expected slim drawW, got ${drawW}x${drawH}`);

  // Walk upward (back view) for several frames and verify zero b_step2 404 requests.
  b.down('ArrowUp');
  b.tick(18);
  b.up('ArrowUp');
  for (const reqPath of b.requests.keys()) {
    assert.equal(reqPath.includes('b_step2'), false, `must never request missing frame: ${reqPath}`);
    assert.equal(reqPath.includes('npcs/walk/hero_'), false, `must never request legacy walk frame: ${reqPath}`);
    assert.equal(reqPath.includes('npcs/hero_'), false, `must never request legacy portrait: ${reqPath}`);
  }
  assert.ok(
    b.requests.has('./assets/v2/overworld/hero_girl_v2_b_step1.png') ||
      b.requests.has('./assets/v2/overworld/hero_girl_v2_b_idle.png'),
    'upward walking must use V2 back walk frames',
  );
});

test('OnlineTrainerCardModal and WorldMapModal render V2 portraits for both genders by default', (t) => {
  const ui = callbacks(t);
  for (const [gender, expectedFile] of [
    ['M', 'trainer_boy_v2.png'],
    ['F', 'trainer_girl_v2.png'],
  ]) {
    const save = createFreshSave(0, gender === 'M' ? '小星' : '小月', gender, '本机', 'huoxintu');
    mount(OnlineTrainerCardModal, {
      ...ui.props,
      isAuthenticated: false,
      localSaveFallback: save,
      targetQuwanId: save.quwanId,
    });
    const imgs = all('.isle-portrait img:last-child');
    assert.ok(imgs.length >= 1);
    assert.ok(
      imgs[0].src.endsWith('/assets/v2/onboarding/' + expectedFile),
      `OnlineTrainerCardModal expected ${expectedFile}, got ${imgs[0].src}`,
    );

    mount(WorldMapModal, {
      currentMapId: 'home',
      serverName: '测试服',
      earnedBadges: [],
      playerGender: gender,
      onTravel: () => {},
      onClose: () => {},
    });
    const pinImg = one('img[alt=当前位置]');
    assert.ok(
      pinImg.src.endsWith('/assets/v2/onboarding/' + expectedFile),
      `WorldMapModal expected ${expectedFile}, got ${pinImg.src}`,
    );
  }
});

test('vite asset classifier places all 12 core V2 hero portraits and walk frames in boot pack', () => {
  const coreRelPaths = [
    'onboarding/trainer_boy_v2.png',
    'onboarding/trainer_girl_v2.png',
    'overworld/hero_boy_v2_f_idle.png',
    'overworld/hero_boy_v2_f_step1.png',
    'overworld/hero_boy_v2_f_step2.png',
    'overworld/hero_boy_v2_b_idle.png',
    'overworld/hero_boy_v2_b_step1.png',
    'overworld/hero_girl_v2_f_idle.png',
    'overworld/hero_girl_v2_f_step1.png',
    'overworld/hero_girl_v2_f_step2.png',
    'overworld/hero_girl_v2_b_idle.png',
    'overworld/hero_girl_v2_b_step1.png',
    'overworld/npc_xiaowu_v2.png',
    'overworld/npc_jenny_v2.png',
  ];
  for (const rel of coreRelPaths) {
    const filename = rel.split('/').pop();
    assert.deepEqual(classifyAsset('v2', rel, filename), { pack: 'boot', group: 'v2' }, rel);
  }
  assert.deepEqual(
    classifyAsset('v2', 'postbattle/sunny_settlement_board.png', 'sunny_settlement_board.png'),
    { pack: 'ondemand', group: 'v2' },
  );
  // Retired legacy default hero & V2-upgraded NPC art stay out of the boot preload pack.
  for (const legacyRel of ['hero_boy.png', 'hero_girl.png', 'xiaowu.png', 'jenny.png', 'walk/hero_boy_f_idle.png']) {
    const filename = legacyRel.split('/').pop();
    assert.deepEqual(classifyAsset('npcs', legacyRel, filename), { pack: 'ondemand', group: 'npcs' }, legacyRel);
  }
  assert.deepEqual(classifyAsset('npcs', 'mo.png', 'mo.png'), { pack: 'boot', group: 'npcs' });
});

test('getNpcAssetPath and computeNpcDrawRect unify V2 Xiaowu and Jenny without distorting aspect ratios', () => {
  const xiaowuPath = getNpcAssetPath('xiaowu');
  const jennyPath = getNpcAssetPath('jenny');
  assert.equal(xiaowuPath, './assets/v2/overworld/npc_xiaowu_v2.png');
  assert.equal(jennyPath, './assets/v2/overworld/npc_jenny_v2.png');
  assert.equal(getNpcAssetPath('mo'), './assets/npcs/mo.png');
  assert.equal(isV2OverworldNpcSprite(xiaowuPath), true);
  assert.equal(isV2OverworldNpcSprite(jennyPath), true);
  assert.equal(isV2OverworldNpcSprite('./assets/npcs/mo.png'), false);
  assert.ok(existsSync('public/' + xiaowuPath));
  assert.ok(existsSync('public/' + jennyPath));

  const drawH = 123;
  for (const [src, w, h] of [
    [xiaowuPath, 163, 340],
    [jennyPath, 289, 420],
    ['./assets/npcs/mo.png', 320, 320],
    ['./assets/npcs/emily.png', 512, 512],
  ]) {
    const anchor = getSpriteAnchor(src);
    const rect = computeNpcDrawRect(src, w, h, drawH);
    assert.ok(Math.abs(rect.drawW - drawH * (w / h)) < 1e-9);
    assert.equal(rect.drawH, drawH);
    assert.equal(rect.feetAnchorX, anchor.feetAnchor.x);
    assert.equal(rect.feetAnchorY, anchor.feetAnchor.y);
    assert.ok(Math.abs(rect.dx + rect.drawW * anchor.feetAnchor.x) < 1e-9);
    assert.ok(Math.abs(rect.dy + drawH * anchor.feetAnchor.y) < 1e-9);
  }

  // getMapAssetPaths preloads V2 Xiaowu & Jenny for maps where they appear.
  const homeAssets = getMapAssetPaths(MAPS.home);
  assert.ok(homeAssets.includes(xiaowuPath));
  assert.equal(homeAssets.includes('./assets/npcs/xiaowu.png'), false);

  const gymAssets = getMapAssetPaths(MAPS.gym_victory);
  assert.ok(gymAssets.includes(jennyPath));
  assert.equal(gymAssets.includes('./assets/npcs/jenny.png'), false);
});

test('WorldStage renders V2 Xiaowu in home and V2 Jenny in battle_center at true vertical proportions', (t) => {
  const b = world(t, { map: MAPS.home });
  const xwPath = './assets/v2/overworld/npc_xiaowu_v2.png';
  const jnPath = './assets/v2/overworld/npc_jenny_v2.png';
  const patchDims = () => {
    for (const [src, img] of b.requests.entries()) {
      if (src === xwPath) { img.naturalWidth = 163; img.naturalHeight = 340; }
      else if (src === jnPath) { img.naturalWidth = 289; img.naturalHeight = 420; }
      else if (src.startsWith('./assets/npcs/')) { img.naturalWidth = 320; img.naturalHeight = 320; }
    }
  };
  patchDims();
  b.tick();
  const xwCalls = b.art(xwPath);
  assert.equal(xwCalls.length, 1);
  assert.ok(Math.abs(xwCalls[0][3] - xwCalls[0][4] * (163 / 340)) < 1e-6);
  assert.equal(b.requests.has('./assets/npcs/xiaowu.png'), false);

  b.change({ map: MAPS.battle_center });
  patchDims();
  b.tick();
  const jnCalls = b.art(jnPath);
  assert.equal(jnCalls.length, 1);
  assert.ok(Math.abs(jnCalls[0][3] - jnCalls[0][4] * (289 / 420)) < 1e-6);
  assert.equal(b.requests.has('./assets/npcs/jenny.png'), false);
});

test('active src/ contains zero hardcoded legacy hero, xiaowu or jenny default sprite paths', () => {
  const hits = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry)) {
        const text = readFileSync(full, 'utf8');
        if (/assets\/npcs\/(?:hero_|walk\/hero_|xiaowu\.png|jenny\.png)/.test(text)) {
          hits.push(full);
        }
      }
    }
  };
  walk('src');
  assert.deepEqual(hits, []);
});

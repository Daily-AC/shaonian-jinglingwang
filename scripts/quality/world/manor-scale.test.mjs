import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAPS } from '../../../src/data/world.ts';
import { HD_HEIGHT, HD_WIDTH } from '../../../src/engine/stageScale.ts';
import { getManorActorMetrics, MANOR_FACILITIES } from '../../../src/v2/overworld/manorLayout.ts';
import { world } from './scene.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');

test('manor actor metrics keep portrait mobile unchanged while scaling PC landscape to 19%-23% viewport height', () => {
  const portrait = getManorActorMetrics(true);
  const landscape = getManorActorMetrics(false);

  // Portrait mobile (780x1688) must stay strictly identical to its baseline.
  assert.deepEqual(portrait, {
    heroWalkHeight: 256,
    heroIdleHeight: 265,
    petSize: 256,
    headNameOffset: 265,
    shadowScale: 1,
    followerShadowOffsetX: 15,
    companionOffsetX: 218,
    companionOffsetY: 7,
    arrivalX: 365,
    arrivalY: 348,
    petHitRx: 59,
    petHitOffsetY: 84,
    petHitRy: 87,
    heartOffsetY: 160,
  });

  // PC landscape (1280x720) scales visible hero/pet heights into the 19%-23% band.
  const visibleIdleRatio = (landscape.heroIdleHeight * 0.906) / HD_HEIGHT;
  const visibleWalkRatio = (landscape.heroWalkHeight * 0.871) / HD_HEIGHT;
  const visiblePetRatio = (landscape.petSize * 0.905) / HD_HEIGHT;
  for (const ratio of [visibleIdleRatio, visibleWalkRatio, visiblePetRatio]) {
    assert.ok(ratio >= 0.19 && ratio <= 0.23, `expected visible ratio in [0.19, 0.23], got ${ratio.toFixed(4)}`);
  }

  // Shadows, hitboxes, speech bubble offset, companion spacing and hearts all tighten proportionally.
  assert.ok(landscape.heroIdleHeight < portrait.heroIdleHeight);
  assert.ok(landscape.heroWalkHeight < portrait.heroWalkHeight);
  assert.ok(landscape.petSize < portrait.petSize);
  assert.equal(landscape.headNameOffset, landscape.heroIdleHeight);
  assert.ok(landscape.shadowScale > 0.5 && landscape.shadowScale < 0.75);
  assert.ok(landscape.followerShadowOffsetX < portrait.followerShadowOffsetX);
  assert.ok(landscape.companionOffsetX < portrait.companionOffsetX);
  assert.ok(landscape.petHitRx < portrait.petHitRx);
  assert.ok(landscape.petHitOffsetY < portrait.petHitOffsetY);
  assert.ok(landscape.petHitRy < portrait.petHitRy);
  assert.ok(landscape.heartOffsetY < portrait.heartOffsetY);
});

test('manor facility plaques stay inside their hitboxes, stage bounds, and clear of the PC dock', () => {
  assert.equal(MANOR_FACILITIES.length, 4);
  const dockBox = { x0: 377, y0: 618, x1: 377 + 526, y1: 712 };
  const doorBox = { x0: 0, y0: 511, x1: 133, y1: 720 };

  const hits = MANOR_FACILITIES.map(({ id, hit: [l, t, w, h], sign: [cx, cy, sw, sh] }) => {
    const sx0 = cx - sw / 2;
    const sy0 = cy - sh / 2;
    const sx1 = cx + sw / 2;
    const sy1 = cy + sh / 2;
    assert.ok(sx0 >= l && sx1 <= l + w, `${id} sign X [${sx0}, ${sx1}] must stay inside hit [${l}, ${l + w}]`);
    assert.ok(sy0 >= t && sy1 <= t + h, `${id} sign Y [${sy0}, ${sy1}] must stay inside hit [${t}, ${t + h}]`);
    assert.ok(l >= 0 && t >= 0 && l + w <= HD_WIDTH && t + h <= HD_HEIGHT, `${id} hit out of 1280x720 bounds`);
    assert.ok(sw <= 160 && sh <= 60, `${id} landscape sign ${sw}x${sh} should stay compact`);
    const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
    const hitRect = { id, x0: l, y0: t, x1: l + w, y1: t + h };
    assert.equal(overlaps(hitRect, dockBox), false, `${id} hit must not overlap landscape dock`);
    assert.equal(overlaps(hitRect, doorBox), false, `${id} hit must not overlap cottage door`);
    return hitRect;
  });

  for (let i = 0; i < hits.length; i += 1) {
    for (let j = i + 1; j < hits.length; j += 1) {
      const a = hits[i];
      const b = hits[j];
      const overlap = a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
      assert.equal(overlap, false, `${a.id} and ${b.id} hitboxes must not overlap`);
    }
  }
});

test('WorldStage draws scaled manor actors and tightens pet hitbox in PC landscape', t => {
  const landscape = getManorActorMetrics(false);

  const pc = world(t, {
    map: MAPS.manor,
    at: { x: landscape.arrivalX, y: landscape.arrivalY },
    settings: { tutorialStep: 6, portraitManor: false },
  });
  pc.tick();

  const pcHeroDraw = pc.art('./assets/v2/onboarding/trainer_girl_v2.png');
  assert.equal(pcHeroDraw.length, 1);
  assert.equal(pcHeroDraw[0][4], landscape.heroIdleHeight);

  const pcPetDraw = pc.art('./assets/sprites/huoxintu.png');
  assert.equal(pcPetDraw.length, 1);
  assert.equal(pcPetDraw[0][4], landscape.petSize);

  const f = pc.api.getFollowerPos();
  // Point well above the scaled pet (would have been inside old 256px hit ellipse y - 165) must miss.
  pc.hover(f.x, f.y - 165);
  assert.equal(pc.canvas.style.cursor, 'default');
  // Center of the scaled pet must hit and allow petting.
  pc.hover(f.x, f.y - landscape.petHitOffsetY);
  assert.equal(pc.canvas.style.cursor, 'pointer');
  pc.tap(f.x, f.y - landscape.petHitOffsetY);
  assert.equal(pc.events.pets.length, 1);
});

test('WorldStage preserves legacy manor actor sizes in portrait mobile mode', t => {
  const portrait = getManorActorMetrics(true);

  const mobile = world(t, {
    map: MAPS.manor,
    at: { x: portrait.arrivalX, y: portrait.arrivalY },
    settings: { tutorialStep: 6, portraitManor: true },
  });
  mobile.tick();

  const mobileHeroDraw = mobile.art('./assets/v2/onboarding/trainer_girl_v2.png');
  assert.equal(mobileHeroDraw.length, 1);
  assert.equal(mobileHeroDraw[0][4], portrait.heroIdleHeight);

  const mobilePetDraw = mobile.art('./assets/sprites/huoxintu.png');
  assert.equal(mobilePetDraw.length, 1);
  assert.equal(mobilePetDraw[0][4], portrait.petSize);
});

test('ManorHud.css scopes PC landscape adjustments cleanly without mutating portrait phone rules', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/v2/overworld/ManorHud.css'), 'utf8');
  const landscapeIdx = css.indexOf('@media (orientation: landscape)');
  const portraitIdx = css.indexOf('@media (orientation: portrait)');
  const sceneIdx = css.indexOf('[data-scene="manor"] .courtyard-title');
  assert.ok(landscapeIdx > 0, 'expected @media (orientation: landscape) block');
  assert.ok(landscapeIdx < portraitIdx, 'landscape overrides must precede portrait block');
  assert.ok(portraitIdx < sceneIdx, 'portrait mobile [data-scene="manor"] rules must stay last');
  const landscapeBlock = css.slice(landscapeIdx, portraitIdx);
  assert.match(landscapeBlock, /\.courtyard-dock\s*\{[^}]*width:\s*526px/);
  assert.match(landscapeBlock, /\.courtyard-title\s*\{[^}]*width:\s*198px/);
  assert.match(landscapeBlock, /button\[aria-label="游戏设置"\]\s*\{[^}]*width:\s*50px/);
});

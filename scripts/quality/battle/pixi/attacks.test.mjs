import { getEventListeners } from 'node:events';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Graphics, Texture, TextureSource } from 'pixi.js';
import { scene, close, settle } from './scene.mjs';
import { attackCases } from './cases.mjs';
import { attackTimes, renderSamples } from './frames.mjs';
import expected from './reference.json' with { type: 'json' };

beforeEach((t) => {
  const line = Graphics.prototype.lineTo;
  t.mock.method(Graphics.prototype, 'lineTo', function (x, y, ...rest) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), 'vector path must stay on the battle canvas');
    return line.call(this, x, y, ...rest);
  });
});

const count = (s, what) => s.trace.filter(([event]) => event === what).length;
const glyphs = (group) => group.children.at(-1).children.filter((g) => g.texture?.label);
const digits = (group) =>
  glyphs(group)
    .map((g) => ({ plus: '+', minus: '-' })[g.texture.label] ?? g.texture.label)
    .join('');
const art = (s, key) => s.ctx.vfxLayer.children.find((x) => x.texture?.label === key);

async function resting(s) {
  await s.end();
  assert.equal(
    getEventListeners(s.abort.signal, 'abort').length,
    0,
    'remove the completed turn from the stage lifetime',
  );
  assert.equal(count(s, 'hp'), 1, 'an action must commit HP exactly once');
  const { cameraRig, cameraRoot } = s.ctx;
  assert.deepEqual(
    [cameraRig.x, cameraRig.y, cameraRig.scale.x, cameraRig.scale.y, cameraRoot.x, cameraRoot.y],
    [640, 360, 1, 1, 0, 0],
  );
  for (const { shadow, visualWrap: w, sprite, baseScaleX, baseScaleY } of Object.values(s.fighters)) {
    for (const v of [w.x, w.y, w.rotation, shadow.x]) close(v, 0);
    for (const v of [w.scale.x, w.scale.y, shadow.scale.x, shadow.scale.y]) close(v, 1);
    close(sprite.scale.x, baseScaleX);
    close(sprite.scale.y, baseScaleY);
    close(shadow.alpha, 0.46);
  }
  if (s.permanent) {
    assert.equal(s.fighters.enemy.sprite.filters?.length, 1);
    assert.ok(s.fighters.enemy.sprite.filters[0] === s.permanent, 'preserve the permanent shiny palette');
  }
}

test('the first physical contact moves between the optical centers before committing HP', async () => {
  const s = scene();
  const attacker = s.fighters.player,
    defender = s.fighters.enemy;
  await s.attack('zhuangji');
  assert.equal(getEventListeners(s.abort.signal, 'abort').length, 1);
  assert.ok(s.ctx.afterimageLayer.children.length);
  s.at(0.0756);
  close(attacker.visualWrap.x, -13.5);
  close(attacker.visualWrap.y, 3);
  s.at(0.359);
  assert.deepEqual(s.trace, []);
  s.at(0.36);
  assert.deepEqual(s.trace, [
    ['hp'],
    ['shake', 'enemy', false],
    ['hurt', 'enemy', 'hurt', './assets/sprites/huoxintu_hurt.png'],
  ]);
  close(attacker.visualWrap.x, 403.6);
  close(attacker.visualWrap.y, 12);
  close(attacker.shadow.x, 403.6);
  close(attacker.visualWrap.rotation, 0.09);
  assert.equal(art(s, 'impactGoldBoom').tint, 0xffefa0);
  s.at(0.388);
  close(s.ctx.cameraRoot.x, 3);
  assert.equal(s.ctx.popupLayer.children[0].alpha, 0);
  s.at(0.4775);
  close(defender.visualWrap.x, 31);
  close(defender.visualWrap.y, -12.75);
  close(defender.visualWrap.rotation, 0.1);
  close(defender.shadow.x, 31);
  close(defender.shadow.alpha, 0.385);
  const [popup] = s.ctx.popupLayer.children;
  assert.equal(digits(popup), '-31');
  assert.deepEqual([popup.x, popup.y, popup.alpha], [865, 279, 1]);
  await resting(s);
});

test('both hands of a combo hit in order and only the final strike applies damage', async () => {
  const s = scene();
  await s.attack('geshan_daniu', { damage: 166, isCrit: true });
  const popups = s.ctx.popupLayer.children;
  assert.deepEqual(popups.map(digits), ['-43', '-46', '-77']);
  assert.deepEqual(
    popups.map((p) => glyphs(p).at(-1).height),
    [46, 46, 78],
  );
  const guest = s.fighters.enemy;
  s.at(0.439);
  assert.deepEqual(s.trace, []);
  s.at(0.4985);
  close(guest.visualWrap.x, 14);
  close(guest.visualWrap.y, -3);
  assert.equal(count(s, 'hurt'), 1);
  assert.equal(count(s, 'hp'), 0);
  s.at(0.6985);
  close(guest.visualWrap.x, -14);
  assert.equal(count(s, 'hurt'), 2);
  s.at(0.859);
  assert.equal(count(s, 'hp'), 0);
  s.at(0.86);
  assert.deepEqual(
    s.trace.map(([event]) => event),
    ['hurt', 'hurt', 'hp', 'shake', 'hurt'],
  );
  assert.deepEqual(s.trace[3], ['shake', 'enemy', true]);
  s.at(0.93);
  close(s.ctx.cameraRig.scale.x, 1.27);
  await resting(s);
});

test('damage below the shake threshold, a missing denominator and exactly thirty percent differ', async () => {
  for (const [damage, defenderMaxHp, heavy] of [
    [29, 100, false],
    [30, 100, true],
    [31, 100, true],
    [31, undefined, false],
    [31, 0, false],
  ]) {
    const s = scene();
    await s.attack('zhuangji', { damage, defenderMaxHp });
    await resting(s);
    assert.deepEqual(
      s.trace.find(([event]) => event === 'shake'),
      ['shake', 'enemy', heavy],
    );
  }
});

test('low power, close-up and ultimate strikes have distinct impacts, with reduced zoom and no shake on a gentle strike', async () => {
  for (const [move, options, cue, time, zoom, distance, mid] of [
    ['zhuangji', { gentle: true }, { isCrit: true }, 0.36, 1.055, 14, 0.081],
    ['zhuangji', {}, { effectivenessTag: 'weak' }, 0.36, 1.055, 14, 0.081],
    ['zhuangji', {}, { effectivenessTag: 'strong' }, 0.44, 1.13, 56, 0.1725],
    ['huohua', {}, {}, 0.43, 1.055, 31, 0.1175],
    ['dianji', {}, {}, 0.33, 1.055, 31, 0.1175],
    ['judu_zhiyi', {}, {}, 0.48, 1.13, 31, 0.1175],
    ['dizhen', {}, {}, 0.44, 1.13, 56, 0.1725],
    ['geshan_daniu', { tier: 'low' }, {}, 0.36, 1.055, 56, 0.1725],
    ['dianguang_shihuo', { tier: 'low' }, {}, 0.28, 1.055, 31, 0.1175],
    ['zhuanao', {}, { attackerSide: 'enemy', isCrit: true }, 0.28, 1.13, -56, 0.1725],
  ]) {
    const s = scene(options);
    await s.attack(move, cue);
    if (options.gentle || options.tier === 'low') assert.equal(s.ctx.afterimageLayer.children.length, 0);
    if (options.gentle) assert.equal(art(s, 'impactGoldBoom').tint, 0x76f4c1);
    s.at(time - 0.001);
    assert.equal(count(s, 'hp'), 0, move);
    s.at(time);
    assert.equal(count(s, 'hp'), 1, move);
    if (cue.attackerSide === 'enemy') {
      close(s.fighters.enemy.visualWrap.x, -403.6);
      close(s.fighters.enemy.visualWrap.y, -48);
    }
    s.at(time + 0.028);
    close(s.ctx.cameraRoot.x, distance === 14 ? 0 : Math.abs(distance) === 56 ? 6 : 3);
    s.at(time + mid);
    close(s.ctx.cameraRig.scale.x, zoom);
    close((cue.attackerSide === 'enemy' ? s.fighters.player : s.fighters.enemy).visualWrap.x, distance);
    await resting(s);
  }
});

test('reduced motion resolves once at the same beat with a static complete value or status', async () => {
  for (const [move, opts, number, anchor] of [
    ['guanghe_zuoyong', { healAmount: 89, damage: 0 }, '+89', [345, 239]],
    ['xiaoye_xiqu', { damage: 41, healAmount: 10 }, '-41', [925, 290]],
    ['xuqi', { statDeltaSummary: '攻击 +1', damage: 0 }, '攻击 +1', [925, 290]],
    ['huohua', { attackerSide: 'enemy', damage: 43, isCrit: true }, '-43', [345, 239]],
    ['huohua', { damage: 0 }, null, null],
  ]) {
    const s = scene({ reduced: true });
    await s.attack(move, opts);
    s.at(0.239);
    assert.deepEqual(s.trace, []);
    s.at(0.24);
    assert.deepEqual(s.trace, [['hp']]);
    assert.equal(s.ctx.popupLayer.children.length, number ? 1 : 0);
    if (number) {
      const [popup] = s.ctx.popupLayer.children;
      assert.equal(popup.children[0]?.text ?? digits(popup), number);
      for (const time of [0.26, 0.7]) {
        s.at(time);
        assert.deepEqual([popup.x, popup.y], anchor);
        assert.equal(popup.alpha, 1);
        assert.equal(s.ctx.cameraRig.scale.x, 1);
        assert.equal(s.ctx.vfxLayer.children.length, 0);
        assert.equal(s.ctx.cinemaLayer.children.length, 0);
        assert.equal(s.fighters.enemy.visualWrap.x, 0);
        assert.equal(s.fighters.player.visualWrap.x, 0);
      }
      s.at(0.95);
      assert.ok(popup.alpha < 1 && popup.alpha > 0);
    }
    await resting(s);
    assert.deepEqual(s.trace, [['hp']]);
  }
});

test('a missing or retired digit substitutes a whole signed number, never a partial amount', async () => {
  for (const [missing, cue, value] of [
    ['1', {}, '-31'],
    ['minus', { isCrit: true }, '-31'],
    ['3', { effectivenessTag: 'weak' }, '-31'],
    ['1', { effectivenessTag: 'strong' }, '-31'],
    ['plus', { damage: 0, healAmount: 31 }, '+31'],
  ]) {
    const s = scene();
    const retired = new Texture({ source: new TextureSource({ width: 100, height: 160 }) });
    retired.destroy(true);
    s.ctx.atlas.digits[missing] = missing === '1' ? retired : null;
    await s.attack(cue.healAmount ? 'guanghe_zuoyong' : 'dianji', cue);
    const [group] = s.ctx.popupLayer.children;
    assert.equal(group.children.at(-1).children.at(-1).text, value);
    assert.equal(glyphs(group).length, 0);
    await resting(s);
  }
});

test('buffs and weather use the caster while debuffs use the opponent; neither calls damage reactions', async () => {
  for (const [move, x, y, key] of [
    ['xuqi', 345, 310, 'buffPillar'],
    ['nani', 925, 361, 'buffPillar'],
    ['lieri_yanyang', 345, 310, 'chargeStar'],
    ['mantian_piaoxue', 345, 310, 'chargeStar'],
    ['guanghe_zuoyong', 345, 310, 'healPetals'],
  ]) {
    const s = scene();
    const healing = move === 'guanghe_zuoyong';
    await s.attack(move, { damage: 0, healAmount: healing ? 87 : 0, statDeltaSummary: '速度 -1' });
    const [label] = s.ctx.popupLayer.children;
    assert.deepEqual([label.x, label.y], [x, y]);
    assert.equal(healing ? digits(label) : label.children[0].text, healing ? '+87' : '速度 -1');
    assert.ok(art(s, key));
    s.at(0.279);
    assert.deepEqual(s.trace, []);
    close(s.ctx.cameraRig.scale.x, 1.07);
    s.at(0.28);
    assert.deepEqual(s.trace, [['hp']]);
    await resting(s);
    assert.deepEqual(s.trace, [['hp']]);
  }
});

test('late optional art cannot prevent a partial atlas from finishing an action', async () => {
  for (const move of [
    'zhuangji',
    'zhuanao',
    'huohua',
    'dianji',
    'xiaoye_xiqu',
    'shuiqiang',
    'bingzhui',
    'xiaodiji',
    'fengji',
    'anying_qiu',
    'diyu_zhanche',
    'geshan_daniu',
    'lizi_chongji',
    'zhicai',
    'lieri_yanyang',
  ]) {
    const s = scene();
    for (const key of Object.keys(s.ctx.atlas))
      if (!['digits', 'chariotFrames'].includes(key)) s.ctx.atlas[key] = null;
    s.ctx.atlas.chariotFrames.fill(null);
    await s.attack(move, { defenderHurtAssetPath: null, damage: move === 'lieri_yanyang' ? 0 : 38 });
    if (move !== 'lieri_yanyang') assert.equal(digits(s.ctx.popupLayer.children.at(-1)).startsWith('-'), true);
    await resting(s);
    if (move === 'zhuangji') assert.deepEqual(s.trace.at(-1), ['hurt', 'enemy', undefined, null]);
  }
});

test('a missing fighter applies the result without visuals; a canceled stage applies nothing', async () => {
  for (const missing of ['enemy', 'player']) {
    const s = scene();
    s.ctx.getFighter = (side) => (side === missing ? null : s.fighters[side]);
    await s.attack('zhuangji');
    assert.deepEqual(s.trace, [['hp']]);
    assert.equal(s.completed, true);
    assert.ok(!s.timeline);
  }
  const s = scene();
  s.abort.abort();
  let requests = 0;
  s.ctx.loadHurtTexture = async () => {
    requests++;
    return null;
  };
  await s.attack('zhuangji');
  assert.equal(requests, 0);
  assert.deepEqual(s.trace, []);
  assert.equal(s.completed, true);
  assert.ok(!s.timeline);
});

test('an already removed fighter is not repositioned by the return animation', async () => {
  const s = scene();
  await s.attack('zhuangji');
  s.at(0.38);
  const fighters = Object.values(s.fighters);
  const offsets = fighters.map((f) => f.shadow.x);
  for (const f of fighters) f.visualWrap.destroy();
  s.at(0.52);
  assert.deepEqual(
    fighters.map((f) => f.shadow.x),
    offsets,
  );
  s.abort.abort();
  await settle();
  assert.equal(getEventListeners(s.abort.signal, 'abort').length, 0, 'remove the canceled action listener');
  assert.equal(s.completed, true);
  assert.ok(!s.timeline.parent);
});

test('element, combo and ultimate frames preserve their distinct paths, camera and impact beats', async () => {
  for (const [name, [options, move, cue]] of Object.entries(attackCases)) {
    const s = scene(options);
    await s.attack(move, cue);
    assert.equal(await renderSamples(s, attackTimes), expected['attack-' + name], name);
    assert.equal(count(s, 'hp'), 1, name);
  }
});

test('flying, shiny, rain and missing film frames retain legible elemental cues', async () => {
  const wind = scene();
  await wind.attack('fengji');
  const gust = art(wind, 'windCyclone');
  assert.deepEqual([gust.x, gust.y, gust.alpha], [381, 460, 0]);
  wind.at(0.43);
  close(gust.x, 944);
  close(gust.y, 468);
  await resting(wind);
  const weather = scene({ tier: 'low' });
  await weather.attack('qiyushu', { damage: 0 });
  assert.equal(art(weather, 'chargeStar').tint, 0x38bdf8);
  assert.notEqual(art(weather, 'chargeStar').blendMode, 'add');
  await resting(weather);
  const sun = scene();
  await sun.attack('lieri_yanyang', { attackerIsShiny: true, damage: 0 });
  assert.equal(art(sun, 'buffPillar').tint, 0xd946ef);
  await resting(sun);
  const fire = scene();
  await fire.attack('huohua', { attackerIsShiny: true });
  assert.equal(art(fire, 'fireBurst').tint, 0xd946ef);
  assert.equal(art(fire, 'fireBurst').filters?.length ?? 0, 0);
  await resting(fire);
  const burst = scene();
  burst.ctx.atlas.chariotFrames[1] = null;
  await burst.attack('diyu_zhanche');
  const flicker = art(burst, 'frame0');
  assert.ok(flicker);
  assert.equal(flicker.filters?.length ?? 0, 0);
  flicker.destroy();
  burst.at(0.6);
  assert.ok(art(burst, 'frame4'));
  await resting(burst);
});

test('the final reset also normalizes a displaced layer and inherited transforms', async () => {
  for (const support of [true, false]) {
    const s = scene();
    await s.attack(support ? 'xuqi' : 'huohua', { damage: support ? 0 : 24 });
    const { cameraRoot, cameraRig } = s.ctx;
    s.at(s.timeline.duration() - 0.0002);
    cameraRoot.position.set(3.5, -1.5);
    cameraRig.position.set(620, 320);
    cameraRig.scale.set(1.19);
    const { player, enemy } = s.fighters;
    player.visualWrap.position.set(31, -7);
    player.visualWrap.rotation = 0.08;
    if (!support) {
      for (const f of [player, enemy]) {
        f.visualWrap.scale.set(0.95, 1.05);
        f.shadow.x = 12;
        f.shadow.alpha = 0.24;
        f.shadow.scale.set(0.65);
        f.sprite.scale.set(0.81, 0.73);
      }
      enemy.visualWrap.rotation = -0.12;
      enemy.visualWrap.position.set(22, -14);
      enemy.visualWrap.filters = [s.permanent];
    }
    await resting(s);
    assert.equal(enemy.visualWrap.filters?.length ?? 0, 0);
  }
});

test('static status mode keeps its label still while full motion lifts it above the fighter', async () => {
  const full = scene(),
    quiet = scene({ reduced: true });
  for (const s of [full, quiet]) await s.attack('xuqi', { damage: 0, statDeltaSummary: '攻击 +1' });
  for (const s of [full, quiet]) {
    const [group] = s.ctx.popupLayer.children;
    const y = group.y;
    s.at(0.66);
    if (s === quiet) close(group.y, y);
    else assert.ok(group.y < y - 25, 'status text must float clear of the fighter');
    await resting(s);
  }
});

test('a low-quality bolt still draws a continuous rounded three-stroke path', async () => {
  const s = scene({ tier: 'low' });
  await s.attack('dianji');
  const bolt = s.ctx.vfxLayer.children.find((c) => c.context?.instructions?.length === 3);
  assert.ok(bolt);
  assert.deepEqual(
    bolt.context.instructions.map(({ data }) => [data.style.width, data.style.join, data.style.cap]),
    [
      [20, 'round', 'round'],
      [12, 'round', 'round'],
      [5, 'round', 'round'],
    ],
  );
  assert.notEqual(art(s, 'chargeStar').blendMode, 'add');
  await resting(s);
});

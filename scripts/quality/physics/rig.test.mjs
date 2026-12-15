import { test } from 'node:test';
import assert from 'node:assert/strict';
import { art, host, sceneModule, close, settle } from './display.mjs';
import { frames } from './frames.mjs';
const {
  loadRig2DManifest: manifest,
  prewarmRig2D: warm,
  createRig2DInstance: create,
} = await sceneModule('runtime/rig2d');
const hero = './assets/v2/rigs/hero_boy/rig.json',
  rabbit = './assets/v2/rigs/huobaotu/rig.json';
const stand = { dt: 1 / 60, elapsed: 0, vx: 0, vy: 0, facingLeft: false, reducedMotion: true };
function actor(rig) {
  const flip = rig.container.children[0],
    group = flip.children[0];
  const part = Object.fromEntries(rig.manifest.parts.map((spec, i) => [spec.id, group.children[i]]));
  return { flip, group, part };
}
const positions = (plane) => plane.geometry.getAttribute('aPosition').buffer.data;

test('rig requests coalesce while loading, prewarm all layers, and fail closed on unusable media', async (t) => {
  const pending = Promise.withResolvers();
  const requests = [];
  const h = host(t, {
    manifests: (path) => {
      requests.push(path);
      if (path === 'defer-rig') return pending.promise;
      if (path === 'corrupt-rig') return new Response('not a valid manifest');
      if (path === 'missing-rig') return new Response(null, { status: 404 });
      throw new TypeError('offline');
    },
  });
  const data = { id: 'deferred', parts: [{ path: 'first' }, { path: 'second' }] };
  const pendingWarm = warm('defer-rig');
  const concurrent = manifest('defer-rig');
  await settle();
  assert.deepEqual(requests, ['defer-rig']);
  assert.deepEqual(h.requests, []);
  pending.resolve(Response.json(data));
  await pendingWarm;
  assert.deepEqual(await concurrent, data);
  assert.deepEqual(h.requests, ['first', 'second']);
  assert.deepEqual(await manifest('defer-rig'), data);
  assert.equal(requests.length, 1);
  for (const id of ['missing-rig', 'corrupt-rig', 'offline-rig']) {
    assert.equal(await create(id, 100), null);
    await warm(id);
  }
  assert.deepEqual(requests, ['defer-rig', 'missing-rig', 'corrupt-rig', 'offline-rig']);
  assert.deepEqual(h.requests, ['first', 'second']);
});

test('missing one of the existing actor images returns null without breaking future retries of the cached rig', async (t) => {
  const h = host(t, { missing: (path) => path.endsWith('/head.png') });
  assert.equal(await create(hero, 140), null);
  assert.equal(h.requests.length, 6);
  assert.ok(h.requests.at(-1).endsWith('/head.png'));
  h.load = art;
  const next = await create(hero, 140);
  assert.equal(next.targetHeight, 140);
  const head = actor(next).part.head.children[0];
  assert.equal(head.texture.label, './assets/v2/rigs/hero_boy/head.png');
  next.destroy();
  assert.ok(head.destroyed);
});

const realModels = [
  [hero, 143, 'hero_boy', 1 / 3, 38.5 / 3, -431 / 3, 6],
  [rabbit, 107, 'huobaotu', 0.25, 18.125, -101.5, 11],
];
test('the shipped human and rabbit rigs line up at their feet, honor art pivots, and remain independent', async (t) => {
  const h = host(t);
  for (const [path, size, id, scale, headX, headTop, count] of realModels) {
    h.requests.splice(0);
    await warm(path);
    assert.equal(h.requests.length, count);
    const rig = await create(path, size);
    const twin = await create(path, size);
    assert.equal(rig.manifest.id, id);
    assert.equal(rig.targetHeight, size);
    const { flip, group, part } = actor(rig);
    assert.equal(group.children.length, count);
    assert.ok(group.sortableChildren);
    assert.deepEqual([rig.container.x, rig.container.y], [0, 0]);
    assert.deepEqual([flip.scale.x, flip.scale.y], [scale, scale]);
    close(rig.getHeadAnchor().x, headX);
    close(rig.getHeadAnchor().topY, headTop);
    rig.update(stand);
    twin.update(stand);
    for (const spec of rig.manifest.parts) {
      const bone = part[spec.id];
      const image = bone.children[0];
      assert.equal(bone.zIndex, spec.zIndex);
      assert.equal(image.texture.label, spec.path);
      close(bone.x, spec.pivot.x - rig.manifest.feet.x);
      close(bone.y, spec.pivot.y - rig.manifest.feet.y);
      close(image.x + bone.x, spec.rect.x - rig.manifest.feet.x);
      close(image.y + bone.y, spec.rect.y - rig.manifest.feet.y);
      close(image.texture.width * image.scale.x, spec.rect.w);
      close(image.texture.height * image.scale.y, spec.rect.h);
      close(bone.rotation, 0);
    }
    const duplicated = actor(twin).part.head.children[0];
    assert.ok(part.head.children[0].texture === duplicated.texture);
    rig.update({ ...stand, facingLeft: true, dt: 0.05 });
    close(flip.scale.x, -scale);
    close(flip.scale.y, scale);
    close(rig.getHeadAnchor().x, -headX);
    close(twin.getHeadAnchor().x, headX);
    rig.destroy();
    assert.ok(rig.container.destroyed && group.destroyed && flip.destroyed && part.head.destroyed);
    assert.ok(!duplicated.texture.destroyed);
    assert.ok(!duplicated.destroyed);
    rig.update(stand);
    close(rig.getHeadAnchor().x, -headX);
    twin.destroy();
  }
});

test('a turn never folds the silhouette to zero, and offscreen deltas are clamped on both ends', async (t) => {
  host(t);
  for (const [dt, scale, headOffset] of [
    [1 / 44, 0.15, 0],
    [0.024, -0.15, -0.056],
    [0.9, -1, -1],
    [-1, 0.956, 0.956],
  ]) {
    const rig = await create(rabbit, 428);
    const { flip } = actor(rig);
    rig.update({ ...stand, dt, facingLeft: true });
    close(flip.scale.x, scale);
    close(flip.scale.y, 1);
    close(rig.getHeadAnchor().x, 72.5 * headOffset);
    close(rig.getHeadAnchor().topY, -406);
    rig.destroy();
  }
});

test('runners keep the front and back leg angles opposed, absorb sudden turns, and settle after a celebration', async (t) => {
  host(t);
  for (const [path, size, id] of realModels) {
    const rig = await create(path, size);
    const { part, flip } = actor(rig);
    const trace = frames();
    let elapsed = 0;
    function step(vx, vy, dt = 1 / 60, left = vx < 0, reduced = false) {
      elapsed += dt;
      rig.update({ dt, elapsed, vx, vy, facingLeft: left, reducedMotion: reduced });
      trace.add(rig.getHeadAnchor());
      trace.frame(rig.container);
      close(part.leg_front.rotation + part.leg_back.rotation, 2 * part.torso.rotation);
      assert.ok(Math.abs(flip.scale.x) >= flip.scale.y * 0.15 - 0.0001);
      for (const { id, parent, spring } of rig.manifest.parts) {
        if (!spring || id === 'head') continue;
        assert.ok(Math.abs(part[id].rotation - part[parent].rotation) <= spring.maxRad + 1e-8);
      }
    }
    step(0, 0);
    step(120, 0);
    assert.ok(part.leg_front.rotation > part.leg_back.rotation);
    step(165, 30, 0.0075);
    step(169, 33, 0.032);
    for (let i = 0; i < 8; i++) step(260, -25, 0.028);
    assert.ok(part.torso.rotation > 0);
    step(-69, 3, 0.016);
    step(-112, 38, 0.018);
    step(-120, 41, 0.024);
    assert.ok(rig.getHeadAnchor().x < 0);
    step(-150, -20, 0.002);
    rig.triggerBounce();
    step(-156, 0, 0.16);
    step(-85, 0, 0.017);
    rig.triggerBounce(1.7);
    for (let i = 0; i < 18; i++) step(0, 0, 0.045, true);
    for (let i = 0; i < 12; i++) step(0, 0, 0.037, false, true);
    step(110, 30, 0.05, false, true);
    step(153, 10, 0.012, false, true);
    close(part.torso.rotation, 0);
    close(part.leg_front.rotation, 0);
    close(part.torso.scale.x, 1);
    close(part.torso.scale.y, 1);
    for (let i = 0; i < 10; i++) step(0, 0, 0.032);
    step(1, 0, 0.014);
    rig.triggerBounce(0);
    step(0, 0, 0.048);
    const movement = {
      hero_boy: '74705a87f0d487ff02ada9b44066e11dfe0a152314d60e42de67941924e01fdf',
      huobaotu: '87523aaec6e89a60e45a69da7e5d650d6a24cafa482fe94f62fbbd9151670594',
    };
    assert.equal(trace.digest(), movement[id], id + ' runner poses and visible mesh');
    rig.destroy();
  }
});

test('same-size celebration is additive, damped, and never drops below the resting floor', async (t) => {
  host(t);
  for (const [path, size] of realModels) {
    const still = await create(path, size),
      one = await create(path, size),
      two = await create(path, size);
    one.triggerBounce();
    two.triggerBounce(2);
    const heights = [];
    for (let i = 0; i < 120; i++) {
      for (const rig of [still, one, two]) rig.update({ ...stand, elapsed: i / 60 });
      const y = (rig) => actor(rig).part.torso.y;
      const delta = y(still) - y(one);
      assert.ok(delta >= 0);
      if (i < 14) close(y(still) - y(two), delta * 2);
      heights.push(delta);
    }
    assert.ok(heights[0] > 0.45);
    assert.ok(heights[5] > heights[0]);
    assert.ok(heights.at(-1) < 0.02);
    for (const rig of [still, one, two]) rig.destroy();
  }
});

function ribbon(path, flowDir, idx) {
  return {
    id: 'ribbon_' + idx,
    parent: idx === 0 ? 'missing_bone' : null,
    zIndex: idx,
    path,
    rect: { x: 4 + idx * 10, y: 13, w: 48, h: 32 },
    pivot: { x: 32, y: 44 },
    meshWave: { cols: 4, rows: 5, flowDir, ampPx: 7, freq: 0.85, speed: 4 },
  };
}

test('all four mesh directions lock the root while tips follow motion and a sparse rig falls back to its feet', async (t) => {
  const ids = ['left', 'right', 'up', 'down'];
  const data = {
    id: 'test-flag',
    feet: { x: 12, y: 91 },
    visibleHeight: 90,
    locomotion: 'biped_human',
    parts: ids.map((direction, i) => ribbon('weave-' + i, direction, i)),
  };
  host(t, { manifests: async () => Response.json(data) });
  const rig = await create('four-ribbons', 135);
  const { group } = actor(rig);
  assert.deepEqual(rig.getHeadAnchor(), { x: 0, topY: -135 });
  const meshes = group.children.map((b) => b.children[0]);
  const bases = meshes.map((m) => [...positions(m)]);
  const trace = frames();
  rig.update(stand);
  assert.deepEqual([group.children[0].x, group.children[0].y], [20, -47]);
  for (const [i, m] of meshes.entries()) assert.deepEqual([...positions(m)], bases[i]);
  for (const elapsed of [0.12, 0.28, 0.71, 1.23]) {
    rig.update({ ...stand, elapsed, vx: 130, vy: -15, reducedMotion: false });
    trace.frame(rig.container);
    for (const [i, m] of meshes.entries()) {
      const v = positions(m),
        base = bases[i];
      let roots = 0,
        tips = 0;
      for (let j = 0; j < v.length; j += 2) {
        const [x, y] = [base[j], base[j + 1]];
        const welded = [x === m.texture.width, x === 0, y === m.texture.height, y === 0][i];
        if (welded) {
          assert.deepEqual([v[j], v[j + 1]], [x, y]);
          roots++;
        } else if (v[j] !== x || v[j + 1] !== y) tips++;
      }
      assert.equal(roots, i < 2 ? 5 : 4);
      assert.equal(tips, 20 - roots);
    }
  }
  // A collapsed fragment in a partial outfit must not introduce infinities.
  meshes[2].scale.set(0);
  rig.update({ ...stand, elapsed: 2.15, vx: 20, reducedMotion: false });
  trace.frame(rig.container);
  assert.ok(positions(meshes[2]).every(Number.isFinite));
  rig.destroy();
  assert.equal(trace.digest(), 'ede1200ab4c439d2e370645c544c271be744dd6f8cea2482b3c3a92790b6ca3b', 'RIBBONS');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { host, creature, attackCue } from './controller.mjs';
import { close, texture, settle } from './scene.mjs';

const root = (s) => s.stage.children[0].children[0];
// Texture fallback can reverse load order. Identify each fighter by its pedestal.
const pet = (s, side) =>
  root(s).children[6].children.find((actor) => actor.x === (side === 'player' ? 336 : 944)).children[1]
    .children[0];
const art = (path) => texture(path);

for (const failure of ['gpu', 'fighter']) {
  test('an unavailable ' + failure + ' leaves a safe fallback without exposing an empty stage', async (t) => {
    const { server, mount } = host(t);
    if (failure === 'gpu') server.unavailable = true;
    else server.beforeLoad = (url) => (url.includes('huoxintu') ? null : art(url));
    const ctrl = await mount();
    assert.equal(server.order.includes('render'), false);
    assert.equal(server.order.includes('ready:memory'), false);
    assert.equal(
      server.order.some(
        (v) =>
          v ===
          'error:' +
            (failure === 'gpu' ? '战斗画布图形上下文初始化失败，请重试。' : '精灵图片加载失败，请重试。'),
      ),
      true,
    );
    assert.equal(server.disposed, failure === 'gpu' ? 0 : 1);
    assert.equal(server.callbacks.size, 0);
    assert.deepEqual(ctrl.getDiagnostics(), {
      backend: 'canvas_fallback',
      playerOptical: null,
      enemyOptical: null,
    });
    let committed = 0,
      welcomes = 0;
    await ctrl.syncFighter('player', creature('huoxintu'));
    await ctrl.playAttack(attackCue(), () => committed++);
    await ctrl.playFaint('enemy');
    ctrl.playTurnBanner('第 1 回合');
    await ctrl.playCapture({ onWelcome: () => welcomes++ });
    ctrl.applyQuality({ tier: 'low' });
    assert.equal(committed, 1);
    assert.equal(welcomes, 0);
    ctrl.destroy();
  });
}

for (const [weather, total, velocity] of [
  ['rain', 38, [-110, 340]],
  ['sunny', 20, [10, -14]],
  ['snow', 32, [-18, 36]],
  ['sand', 20, [135, 12]],
  ['moon', 20, [-8, -12]],
  ['clear', 0, null],
]) {
  test(
    weather + ' weather respects the frame cap, wraps at all four edges and stops on teardown',
    async (t) => {
      const { server, mount } = host(t);
      const ctrl = await mount({ weather });
      t.after(() => ctrl.destroy());
      const layer = root(server).children[1];
      const [tick] = server.callbacks;
      assert.equal(layer.children.length, total);
      tick({ deltaMS: 1000 });
      assert.equal(layer.visible, total > 0);
      if (total) {
        const [a, b, c, d] = layer.children;
        close(a.x, velocity[0] * 0.05);
        close(a.y, velocity[1] * 0.05);
        a.x = -40;
        b.x = 1400;
        c.y = 800;
        d.y = -90;
        tick({ deltaMS: 16 });
        assert.deepEqual([a.x, b.x, c.y, d.y], [1296, -16, -12, 550]);
      }
      ctrl.destroy();
      tick({ deltaMS: 16 });
      ctrl.playTurnBanner('ignored');
      await ctrl.playFaint('enemy');
      await ctrl.syncFighter('player', creature('mianmianqiu'));
      let applied = 0;
      await ctrl.playAttack(attackCue(), () => applied++);
      assert.equal(applied, 1);
      assert.deepEqual(ctrl.getDiagnostics(), { backend: 'memory', playerOptical: null, enemyOptical: null });
      assert.equal(server.disposed, 1);
    },
  );
}

test('missing background, pedestal and optional shiny art do not hide a valid fighter', async (t) => {
  const { server, mount } = host(t);
  server.beforeLoad = (url) =>
    url.includes('/maps/') || url.includes('pedestal_') || url.endsWith('_shiny.png') ? null : art(url);
  const ctrl = await mount({ player: creature('huobaotu', true), hologramEnemy: true });
  t.after(() => ctrl.destroy());
  assert.equal(server.firstFrame, 2);
  assert.equal(root(server).children[0].children.length, 1);
  assert.equal(root(server).children[3].children.length, 0);
  const player = pet(server, 'player'),
    enemy = pet(server, 'enemy');
  assert.equal(player.texture.label, './assets/sprites/huobaotu.png');
  assert.equal(player.filters?.length, 1);
  assert.equal(enemy.tint, 0x7dd3fc);
  close(enemy.alpha, 0.88);
  assert.ok(server.requests.some((url) => url.endsWith('/huobaotu_shiny.png')));
});

test('dedicated shiny and low-HP fallback portraits retain their identity without duplicate tint filters', async (t) => {
  const { server, mount, options } = host(t);
  const ctrl = await mount({ player: creature('huobaotu', true), enemy: { ...options.enemy, hp: 1 } });
  t.after(() => ctrl.destroy());
  const player = pet(server, 'player'),
    enemy = pet(server, 'enemy');
  assert.equal(player.texture.label, './assets/sprites/huobaotu_shiny.png');
  assert.equal(player.filters?.length ?? 0, 0);
  assert.equal(enemy.texture.label, './assets/sprites/youyalu.png');
  assert.equal(enemy.filters?.length, 1);
  const enemyRequests = server.requests.filter((url) => url.includes('youyalu'));
  assert.deepEqual(enemyRequests, ['./assets/sprites/youyalu.png']);
});

test('optional art arriving after teardown cannot repopulate a disposed stage', async (t) => {
  const { server, mount } = host(t);
  const gate = Promise.withResolvers();
  server.beforeLoad = (url) => (url.includes('/vfx/') ? gate.promise : art(url));
  const ctrl = await mount();
  assert.equal(server.firstFrame, 2);
  ctrl.destroy();
  const shared = texture('shared');
  gate.resolve(shared);
  await settle();
  assert.equal(shared.destroyed, false);
  assert.equal(server.stage.destroyed, true);
  assert.equal(server.order.at(-1), 'destroy');
});

test('missing transient damage art still applies HP and a live animation ends normally', async (t) => {
  const { mount, server, latest } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  const sprite = pet(server, 'enemy'),
    original = sprite.texture.label;
  let applied = 0;
  const turn = ctrl.playAttack(attackCue({ defenderHurtAssetPath: null }), () => applied++);
  await settle();
  const tl = latest();
  tl.time(0.475, false);
  assert.equal(applied, 1);
  assert.equal(sprite.texture.label, original);
  tl.progress(1, false);
  await turn;
  assert.equal(applied, 1);
  assert.equal(sprite.texture.label, original);
});

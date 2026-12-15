import { test } from 'node:test';
import assert from 'node:assert/strict';
import { host, creature, attackCue } from './controller.mjs';
import { settle, texture } from './scene.mjs';

function portraits(server) {
  const actors = server.stage.children[0].children[0].children[6];
  return actors.children.map((c) => c.children[1].children[0].texture.label).sort();
}

for (const side of ['player', 'enemy']) {
  for (const mode of ['replacement', 'recovery']) {
    test(side + ' delayed low-HP art cannot undo a newer ' + mode, async (t) => {
      const { server, mount, options } = host(t);
      options.enemy = creature('huobaotu');
      const ctrl = await mount({}, { tier: 'low', reduced: true });
      t.after(() => ctrl.destroy());
      const original = options[side],
        late = Promise.withResolvers();
      let pendingPath;
      server.beforeLoad = (path) => {
        if (path.endsWith('_hurt.png')) {
          pendingPath = path;
          return late.promise;
        }
        return texture(path);
      };
      const first = ctrl.syncFighter(side, { ...original, hp: 1 }, false);
      await settle();
      assert.ok(pendingPath, 'low HP must request the hurt pose');
      if (mode === 'replacement') await ctrl.syncFighter(side, creature('mianmianqiu'), true);
      else await ctrl.syncFighter(side, original, false);
      const expected = portraits(server);
      const current = mode === 'replacement' ? 'mianmianqiu' : original.speciesId;
      assert.ok(expected.includes('./assets/sprites/' + current + '.png'));
      late.resolve(texture(pendingPath));
      await first;
      assert.deepEqual(portraits(server), expected);
      assert.equal(server.order.at(-1), 'ready:memory');
    });
  }

  test(side + ' delayed attack recovery must respect a new low-HP state', async (t) => {
    const { server, mount, options, latest } = host(t);
    options.enemy = creature('huobaotu');
    const ctrl = await mount();
    t.after(() => ctrl.destroy());
    const original = options[side];
    const path = './assets/sprites/' + original.speciesId;
    const delayed = Promise.withResolvers();
    let requested = false,
      impacts = 0;
    const turn = ctrl.playAttack(
      attackCue({
        attackerSide: side === 'enemy' ? 'player' : 'enemy',
        defenderSide: side,
        defenderHurtAssetPath: path + '_hurt.png',
      }),
      () => impacts++,
    );
    await settle();
    server.beforeLoad = (asset) => {
      if (asset === path + '.png') {
        requested = true;
        return delayed.promise;
      }
      return texture(asset);
    };
    latest().progress(1, false);
    await settle();
    assert.equal(requested, true);
    assert.equal(impacts, 1);
    assert.ok(portraits(server).includes(path + '_hurt.png'));
    await ctrl.syncFighter(side, { ...original, hp: 1 });
    delayed.resolve(texture(path + '.png'));
    await turn;
    assert.ok(
      portraits(server).includes(path + '_hurt.png'),
      'the old healthy texture must not overwrite low HP',
    );
  });
}

test('independent slots may load portraits concurrently and finish in either order', async (t) => {
  const { mount, options, server } = host(t);
  options.enemy = creature('huobaotu');
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  const gate = Promise.withResolvers();
  server.beforeLoad = (url) => (url.endsWith('/huoxintu_hurt.png') ? gate.promise : texture(url));
  const first = ctrl.syncFighter('player', { ...options.player, hp: 1 });
  await ctrl.syncFighter('enemy', { ...options.enemy, hp: 1 });
  gate.resolve(texture('./assets/sprites/huoxintu_hurt.png'));
  await first;
  assert.deepEqual(portraits(server), [
    './assets/sprites/huobaotu_hurt.png',
    './assets/sprites/huoxintu_hurt.png',
  ]);
});

test('a pending replacement cannot report a false load error after the player chose another pet', async (t) => {
  const { mount, server } = host(t);
  const ctrl = await mount({}, { reduced: true });
  t.after(() => ctrl.destroy());
  const gate = Promise.withResolvers();
  server.beforeLoad = (url) => (url.includes('mianmianqiu') ? gate.promise : texture(url));
  const first = ctrl.syncFighter('player', creature('mianmianqiu'), true);
  await ctrl.syncFighter('player', creature('bobo'), true);
  gate.resolve(null);
  await first;
  assert.ok(portraits(server).includes('./assets/sprites/bobo.png'));
  assert.equal(server.order.at(-1), 'ready:memory');
});

test('destroy while a legitimate replacement is loading invalidates its result', async (t) => {
  const { mount, server } = host(t);
  const ctrl = await mount();
  const gate = Promise.withResolvers();
  server.beforeLoad = () => gate.promise;
  const first = ctrl.syncFighter('player', creature('mianmianqiu'), true);
  ctrl.destroy();
  gate.resolve(texture('pending'));
  await first;
  assert.equal(server.disposed, 1);
  assert.equal(server.stage.destroyed, true);
  assert.equal(server.order.at(-1), 'destroy');
});

test('a shared hurt texture can still serve a later valid request for the same fighter', async (t) => {
  const { mount, server, options } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  const hurt = './assets/sprites/huoxintu_hurt.png';
  const asset = texture(hurt);
  const gate = Promise.withResolvers();
  let waiting = 0;
  server.beforeLoad = (url) => {
    if (url === hurt) {
      waiting++;
      return gate.promise;
    }
    return texture(url);
  };
  const first = ctrl.syncFighter('player', { ...options.player, hp: 1 });
  await ctrl.syncFighter('player', options.player);
  const second = ctrl.syncFighter('player', { ...options.player, hp: 2 });
  assert.equal(waiting, 2);
  gate.resolve(asset);
  await Promise.all([first, second]);
  const player = server.stage.children[0].children[0].children[6].children[0].children[1].children[0];
  assert.ok(player.texture === asset);
  assert.equal(asset.destroyed, false);
  await ctrl.syncFighter('player', options.player);
  assert.equal(player.texture.label, './assets/sprites/huoxintu.png');
  assert.equal(asset.destroyed, false);
});

test('the latest request wins even when two replacements use exactly the same portrait', async (t) => {
  const { mount, server } = host(t);
  const ctrl = await mount({}, { reduced: true });
  t.after(() => ctrl.destroy());
  const previous = portraits(server);
  const other = { ...creature('huobaotu'), uid: 'fixture-original' };
  const next = { ...creature('huobaotu'), uid: 'fixture-replacement' };
  const gates = [Promise.withResolvers(), Promise.withResolvers()];
  let index = 0;
  server.beforeLoad = (url) => (url.endsWith('huobaotu.png') ? gates[index++].promise : texture(url));
  const first = ctrl.syncFighter('player', other, true);
  const second = ctrl.syncFighter('player', next, true);
  const art = texture('./assets/sprites/huobaotu.png');
  gates[0].resolve(art);
  await first;
  assert.deepEqual(portraits(server), previous);
  gates[1].resolve(art);
  await second;
  assert.ok(portraits(server).includes(art.label));
  assert.equal(art.destroyed, false);
  await ctrl.syncFighter('player', { ...next, hp: 1 });
  assert.ok(portraits(server).includes('./assets/sprites/huobaotu_hurt.png'));
});

for (const outcome of ['unloaded', 'replaced', 'unavailable']) {
  test('late restoration after impact tolerates a ' + outcome + ' fighter or texture', async (t) => {
    const { mount, server, latest } = host(t);
    const ctrl = await mount();
    t.after(() => ctrl.destroy());
    const gate = Promise.withResolvers();
    let waiting = false;
    let accepted = 0;
    const turn = ctrl.playAttack(attackCue(), () => accepted++);
    await settle();
    server.beforeLoad = (asset) => {
      if (asset.includes('youyalu')) {
        waiting = true;
        return gate.promise;
      }
      return texture(asset);
    };
    latest().progress(1, false);
    await settle();
    assert.equal(waiting, true);
    assert.equal(accepted, 1);
    if (outcome === 'unloaded') ctrl.destroy();
    if (outcome === 'replaced') await ctrl.syncFighter('enemy', creature('bobo'), false);
    const before = outcome === 'unloaded' ? null : portraits(server);
    gate.resolve(outcome === 'unavailable' ? null : texture('./assets/sprites/youyalu.png'));
    await turn;
    if (outcome === 'unloaded') assert.equal(server.stage.destroyed, true);
    else assert.deepEqual(portraits(server), before);
    assert.equal(accepted, 1);
  });
}

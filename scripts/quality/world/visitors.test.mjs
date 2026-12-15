import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, one } from '../dom.mjs';
import { MAPS } from '../../../src/data/world.ts';
import { TRAILS } from '../../../src/features/lantern/trail.ts';
import { world, lantern } from './scene.mjs';

function narrowMap(t, options) {
  const b = world(t, options);
  const box = { left:7, top:2, width:653, height:367 };
  b.canvas.getBoundingClientRect.mock.mockImplementation(() => box);
  const active = new Set();
  b.canvas.setPointerCapture = id => active.add(id);
  b.canvas.hasPointerCapture = id => active.has(id);
  b.canvas.releasePointerCapture = id => active.delete(id);
  const pointer = (event, x, y, id = 6) => act(() => {
    b.canvas.dispatchEvent(new PointerEvent(event, {
      clientX:x, clientY:y, pointerId:id, pointerType:'touch', bubbles:true, cancelable:true,
    }));
  });
  const select = unit => {
    const x = box.left + unit.x / 960 * box.width;
    const y = box.top + (unit.y - 36) / 560 * box.height;
    pointer('pointerdown', x, y);
    assert.equal(active.has(6), true);
    pointer('pointermove', x+2, y);
    pointer('pointerup', x+2, y);
    assert.equal(active.size, 0);
    b.tap(x,y);
  };
  return { ...b, select, pointer };
}

const visitors = [
  ['baibaicao','百百草','route11',4], ['haqicao','哈气草','route11',4],
  ['akuyao','阿库鹞','route11',5], ['haidanwan','海胆丸','shanbei',7],
  ['youshuiyi','幼水蜴','shanbei',8], ['linglingmie','铃铃咩','lanxing',12],
  ['xiaojiejie','小杰杰','lanxing',13], ['feiyinu','飞翼奴','route11',5],
  ['xiaolingtong','小灵通','qijie',17], ['qijiaochong','柒角虫','qijie',18],
  ['wasiqiu','瓦斯球','qijie',19], ['dukuoyu','毒蛞蝓','qijie',17],
  ['dianmiemie','电咩咩','chunlei',23],
];
for (const [speciesId, name, map, level] of visitors) {
  test('scaled touch selects the invited ' + name + ' in ' + map, t => {
    const invitation = TRAILS.find(item => item.speciesId === speciesId);
    assert.equal(invitation.map, map);
    const b = narrowMap(t, { map:MAPS[map], settings:{ invitation } });
    b.tick();
    const guest = b.wilds().find(w => w.name === name + ' Lv.' + level);
    assert.ok(guest, name);
    assert.equal(b.art(lantern).length, 1);
    assert.equal(b.events.invitations, 1);
    b.select(guest);
    b.until(() => b.events.encounters.length === 1);
    assert.deepEqual(b.events.encounters, [{
      speciesId, level, isShiny:false, isDreamCatch:MAPS[map].isTownDreamCatch,
    }]);
    assert.deepEqual(b.events.npcs, []);
    assert.deepEqual(b.events.portals, []);
  });
}

test('dragging the touch joystick suppresses its trailing click while the next real tap still works', t => {
  const b = narrowMap(t);
  b.tick();
  const joystick = one('.mob-gh-joy-base');
  b.pointer('pointerdown', 170, 250);
  b.pointer('pointermove', 171, 250);
  assert.equal(joystick.classList.contains('is-active'), false);
  b.pointer('pointermove', 235, 250);
  assert.equal(joystick.classList.contains('is-active'), true);
  b.tick(2);
  assert.equal(b.api.getPlayerPos().x, 191);
  b.pointer('pointerup', 235, 250);
  assert.equal(joystick.classList.contains('is-active'), false);
  const pet = b.wilds().find(w => w.name.startsWith('棉棉球'));
  b.tap(7 + pet.x / 960 * 653, 2 + (pet.y - 36) / 560 * 367);
  b.tick(7);
  assert.equal(b.api.getPlayerPos().x, 191);
  assert.equal(b.events.encounters.length, 0);
  b.select(pet);
  b.until(() => b.events.encounters.length === 1);
  assert.equal(b.events.encounters[0].speciesId, 'mianmianqiu');
});

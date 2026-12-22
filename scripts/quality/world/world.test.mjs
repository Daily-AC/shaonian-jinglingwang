import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, one, unmount } from '../dom.mjs';
import { MAPS } from '../../../src/data/world.ts';
import { TRAILS } from '../../../src/features/lantern/trail.ts';
import { setPerfPreference } from '../../../src/engine/perfProfile.ts';
import { cloud, lantern, point, round, scale, world } from './scene.mjs';

const positions = b => b.wilds().map(w => [w.name, ...point(w)]);
const byName = (b, name) => {
  const found = b.wilds().find(w => w.name.startsWith(name));
  assert.ok(found, 'expected a visible ' + name);
  return found;
};
const invite = name => TRAILS.find(entry => entry.speciesId === name);
const defaultParty = [
  ['钻地鼠 Lv.5',715,320], ['棉棉球 Lv.4',385,335], ['哈气草 Lv.4',646,418], ['百百草 Lv.4',311,420],
];

function returnAfterBattle(b, patch = {}) {
  b.change({ disabled: true, invitation: undefined });
  b.tick(1, 250);
  b.change({ disabled: false, save: { ...b.save, stamina: b.save.stamina - 4, ...patch } });
  b.tick();
}

test('an invitation reuses a real position and a late lantern asset never hides the guest', t => {
  const b = world(t, { hold: [lantern], settings: { captureGuideSpeciesId: 'mianmianqiu' } });
  b.tick();
  assert.equal(b.api.getWildCount(), 4);
  assert.deepEqual(positions(b), defaultParty);
  assert.equal(b.requests.has(lantern), false);
  assert.equal(b.requests.has('./assets/sprites/akuyao.png'), false);
  b.change({ invitation: invite('akuyao') });
  assert.equal(b.requests.has('./assets/sprites/akuyao.png'), true);
  assert.equal(b.events.invitations, 1);
  assert.deepEqual(b.events.toasts, ['阿库鹞来赴约了！找一找挂着小灯笼的伙伴。']);
  b.tick();
  assert.deepEqual(positions(b), [...defaultParty.slice(0, 3), ['阿库鹞 Lv.5',311,420]]);
  assert.equal(b.art('./assets/sprites/akuyao.png').length, 1);
  assert.equal(b.labels().filter(([text]) => text === '教学').length, 1);
  assert.equal(b.art(lantern).length, 0);
  const star = b.surface.trace.findIndex(([op, fill]) => op === 'fillStyle' && fill === '#FFF7AE');
  assert.ok(star > 10);
  const prior = b.surface.trace.slice(0, star);
  const center = prior.findLast(([op]) => op === 'translate');
  assert.ok(center && center.length >= 3);
  assert.deepEqual(prior.findLast(([op]) => op === 'moveTo'), ['moveTo', 18, 0]);

  b.requests.get(lantern).ready();
  b.change({ invitation: invite('baibaicao') });
  b.tick();
  assert.deepEqual(positions(b), [...defaultParty.slice(0, 3), ['百百草 Lv.4',311,420]]);
  assert.equal(b.events.invitations, 2);
  assert.equal(b.events.toasts[1], '百百草来赴约了！找一找挂着小灯笼的伙伴。');
  assert.equal(b.api.getWildCount(), 4);
  assert.equal(b.art(lantern).length, 1);
  const guest = byName(b, '百百草');
  b.hover(guest.x, guest.y - 36);
  assert.equal(b.canvas.style.cursor, 'pointer');
  b.hit(guest);
  assert.equal(b.events.encounters.length, 0);
  b.until(() => b.events.encounters.length === 1);
  assert.deepEqual(b.events.encounters, [{
    speciesId: 'baibaicao', level: 4, isShiny: false, isDreamCatch: undefined,
  }]);
  returnAfterBattle(b);
  assert.equal(b.art(lantern).length, 0);
  assert.equal(b.api.getWildCount(), 4);
});

test('a queued invitation waits for the right map and an uncovered stage, without replaying on ordinary updates', t => {
  const b = world(t, { settings: { invitation: invite('haidanwan') } });
  b.tick();
  assert.equal(b.events.invitations, 0);
  b.change({ map: MAPS.shanbei, disabled: true });
  b.tick();
  assert.equal(b.events.invitations, 0);
  b.change({ disabled: false });
  b.tick();
  assert.deepEqual(positions(b), [
    ['狒狒头领 Lv.10',834,352], ['海胆丸 Lv.7',436,444], ['暖鹦鹉 Lv.8',548,444],
  ]);
  b.change({ tutorialStep: 4 });
  assert.equal(b.events.invitations, 1);
  assert.equal(b.events.toasts[0], '海胆丸来赴约了！找一找挂着小灯笼的伙伴。');
  assert.equal(b.art(lantern).length, 1);
  b.hit(byName(b, '海胆丸'));
  b.until(() => b.events.encounters.length === 1);
  assert.deepEqual(b.events.encounters[0], {
    speciesId:'haidanwan', level:7, isShiny:false, isDreamCatch:true,
  });
  returnAfterBattle(b);
  assert.equal(b.wilds().length, 3);
  assert.equal(b.art(lantern).length, 0);
  b.tick(50);
  const roster = b.wilds();
  assert.equal(roster.length, 3);
  assert.ok(roster[0].x < 834 && roster[0].x >= 818);
});

test('a newly accepted invitation clears pending footsteps without replacing the tutorial opponent', t => {
  const b = world(t);
  b.tick();
  b.hit(byName(b,'棉棉球'));
  b.tick(3);
  assert.equal(b.api.getWalkState().moving, true);
  b.change({ invitation: invite('baibaicao') });
  b.tick(34);
  assert.equal(b.events.encounters.length, 0);
  assert.equal(b.events.invitations, 1);
  assert.equal(b.api.getWalkState().moving, false);
  assert.equal(byName(b, '棉棉球').name, '棉棉球 Lv.4');
  assert.equal(byName(b, '百百草').name, '百百草 Lv.4');
});

test('a mixed road protects both the guaranteed target and the visible shiny companion', t => {
  const map = { ...MAPS.route11, wildSpawns: MAPS.route11.wildSpawns.map(spawn => ({
    ...spawn, shinyChance: spawn.speciesId === 'zuandishu' ? 1 : 0,
  })) };
  const b = world(t, { map, settings: { invitation: invite('akuyao') } });
  b.tick();
  assert.deepEqual(positions(b), [
    ['异色 钻地鼠 Lv.5',715,320], ['棉棉球 Lv.4',385,335], ['哈气草 Lv.4',646,418], ['阿库鹞 Lv.5',311,420],
  ]);
  b.hit(byName(b, '异色 钻地鼠'));
  b.until(() => b.events.encounters.length === 1);
  assert.equal(b.events.encounters[0].speciesId, 'zuandishu');
  assert.equal(b.events.encounters[0].isShiny, true);
});

test('when all roaming slots are shiny the invitation is declined without consuming an encounter', t => {
  const map = { ...MAPS.route11, wildSpawns: MAPS.route11.wildSpawns.map(spawn => ({ ...spawn, shinyChance: 1 })) };
  const b = world(t, { map, settings: { invitation: invite('haqicao') } });
  b.tick();
  assert.deepEqual(positions(b), defaultParty.map(([name, ...xy]) => ['异色 ' + name, ...xy]));
  assert.equal(b.events.invitations, 1);
  assert.deepEqual(b.events.encounters, []);
  assert.deepEqual(b.events.toasts, ['这里有闪光精灵，先遇见它们，再邀请伙伴吧。']);
  assert.equal(b.art(lantern).length, 0);
  b.change({ invitation: invite('akuyao'), onToast: undefined, onInvitationSettled: undefined });
  assert.equal(b.api.getWildCount(), 4);
});

test('a map without guaranteed wilds supports invitations even without callbacks', t => {
  const b = world(t, { map: MAPS.chunlei, settings: {
    invitation: invite('dianmiemie'), onToast: undefined, onInvitationSettled: undefined,
  } });
  b.tick();
  assert.deepEqual(point(byName(b, '电咩咩 Lv.23')), [122,315]);
  assert.equal(b.art(lantern).length, 1);
});

for (const [starter, x, y, follower, roster] of [
  ['huoxintu',385,335,[301,331],[['钻地鼠 Lv.5',715,320],['棉棉球 Lv.4',464,397],['哈气草 Lv.4',646,418],['百百草 Lv.4',358,438]]],
  ['youyalu',602,338,[686,334],[['钻地鼠 Lv.5',774,274],['棉棉球 Lv.4',385,335],['百百草 Lv.4',311,420],['哈气草 Lv.4',550,438]]],
  ['boboxiong',724,370,[640,366],[['钻地鼠 Lv.5',718,238],['棉棉球 Lv.4',385,335],['哈气草 Lv.4',550,418],['百百草 Lv.4',311,420]]],
]) {
  test('a return with ' + starter + ' reserves space around the trainer and follower', t => {
    const b = world(t, { at: { x, y }, starter });
    assert.deepEqual(b.api.getPlayerPos(), { x,y });
    assert.deepEqual(point(b.api.getFollowerPos()), follower);
    b.tick();
    assert.deepEqual(positions(b), roster);
    for (const w of b.wilds()) {
      assert.ok(Math.hypot((w.x-x)/96,(w.y-y+8)/115) >= 0.99);
      assert.ok(Math.hypot((w.x-follower[0])/98,(w.y-follower[1])/118) >= 0.99);
    }
    assert.equal(b.api.triggerFirstWild(), true);
    assert.equal(b.events.encounters[0].speciesId, 'mianmianqiu');
  });
}

for (const snap of [false,true]) {
  test('two wilds make room when ' + (snap ? 'the world is revealed after a dialog' : 'the trainer stops walking'), t => {
    const b = world(t);
    b.tick();
    assert.deepEqual(positions(b), defaultParty);
    assert.deepEqual(b.api.getFollowerPos(), { x:86,y:371 });
    assert.equal(b.down('ArrowRight'), true);
    b.tick(22);
    b.up('ArrowRight');
    assert.deepEqual(b.api.getPlayerPos(), { x:396, y:375 });
    assert.deepEqual(positions(b), defaultParty);
    if (snap) {
      b.change({ disabled: true });
      b.tick();
      assert.deepEqual(positions(b), defaultParty);
      b.change({ disabled: false });
    }
    b.tick();
    assert.ok(byName(b, '棉棉球').x > 385, '棉棉球 should yield space');
    assert.deepEqual(point(byName(b, '钻地鼠')), [715,320]);
    b.tick(19);
    assert.deepEqual(b.api.getFollowerPos(), { x:311, y:371 });
    assert.ok(byName(b, '棉棉球').x > 460);
    b.tick(25);
    assert.equal(b.events.encounters.length, 0);
    b.hit(byName(b, '百百草'));
    b.until(() => b.events.encounters.length === 1);
    assert.equal(b.events.encounters[0].speciesId, 'baibaicao');
  });
}

test('the harbor battle-center label stays above its portal while the road label stays below', t => {
  const b = world(t, { map: MAPS.shanbei });
  assert.deepEqual(b.api.getFollowerPos(), { x:234,y:444 });
  b.tick();
  assert.deepEqual(b.art('./assets/maps/map_shanbei_harbor.4f621bc7.jpg'), [
    ['./assets/maps/map_shanbei_harbor.4f621bc7.jpg',0,0,1280,720],
  ]);
  const offset = (label, direction) => {
    const [, x, y] = b.labels().find(([text]) => text === label);
    const [, cy,,ry] = b.surface.calls('ellipse').find(([cx]) => cx === x);
    assert.equal(round(y - cy), round(direction * (ry + 13 * scale)));
    return [round(x), round(y)];
  };
  assert.deepEqual(offset('VS · 对战中心', -1), [552,408.509]);
  assert.deepEqual(offset('11号公路', 1), [166.667,595.495]);
  b.hover(414,345);
  b.tick();
  assert.ok(offset('VS · 对战中心', -1)[1] < 408.509);
  b.tap(414,345);
  b.until(() => b.events.portals.length === 1);
  assert.equal(b.events.portals[0].id, 'p_sb_to_bc');
});

test('outside the road, facing and the hot spring retain their own follower offsets', t => {
  const b = world(t, { map: MAPS.chunlei, at: { x:480, y:405 } });
  b.tick();
  assert.deepEqual(b.api.getFollowerPos(), { x:436,y:404 });
  b.down('a');
  b.tick(7);
  b.up('a');
  b.tick(16);
  assert.deepEqual(b.api.getPlayerPos(), { x:408,y:405 });
  assert.deepEqual(b.api.getFollowerPos(), { x:452,y:401 });
  b.down('w');
  b.tick(4);
  b.up('w');
  b.tick(19);
  assert.deepEqual(b.api.getPlayerPos(), { x:408,y:364 });
  assert.deepEqual(b.api.getFollowerPos(), { x:452,y:376 });
  b.change({ map: MAPS.route15, hotSpringSoak: { active:true, elapsedSec:30, totalSec:300, canSoakToday:true, monthlyRemaining:2 } });
  b.tick(30);
  assert.deepEqual(b.api.getFollowerPos(), { x:486,y:268 });
  assert.deepEqual(b.api.getPlayerPos(), { x:612,y:366 });
});

test('street lights follow the actual world position, progress, power preference and motion setting', t => {
  const b = world(t, { map: MAPS.chunlei, at: { x:480, y:405 } });
  b.tick();
  assert.equal(b.art(lantern).length, 0);
  const change = { ...b.save, party: [{ ...b.save.party[0], speciesId:'dianmiemie' }] };
  b.change({ save: change, festival: { songs:[1,2,3], watch:1, companions:['dianmiemie'] } });
  b.tick();
  assert.deepEqual(b.art(lantern).map(call => [call[1],call[7]]),
    [[160,62],[320,62],[0,62],[160,73],[320,62],[0,62],[160,62]]);
  const glow = b.surface.calls('arc').filter(args => args[2] === 2.4);
  assert.equal(glow.length, 5);
  assert.deepEqual(glow[0].slice(0,2).map(round), [646.639,485.963]);
  assert.deepEqual(b.art(cloud)[0].slice(1).map(round), [224,224,224,224,611.41,232.346,84,84]);
  b.setReduced(true);
  b.tick();
  assert.deepEqual(b.art(cloud)[0].slice(1).map(round), [224,224,224,224,708,229.521,84,84]);
  b.setReduced(false);
  setPerfPreference('saver');
  b.tick();
  assert.equal(b.surface.calls('arc').filter(args => args[2] === 2.4).length, 0);
  b.change({ festival: { songs:[0,0,0], watch:0, companions:[] } });
  b.tick();
  assert.equal(b.art(lantern).length, 0);
  assert.equal(b.art(cloud).length, 0);
  unmount();
  assert.equal(b.raf.size, 0);
});

// Keep the production movement, sampling, collisions and input handlers.
// A small deterministic lane isolates which destination must be reserved first.
const spawn = (speciesId, x, y, weight = 1) => ({
  speciesId, weight, anchor: { x,y }, minLevel:4, maxLevel:4, shinyChance:0,
});
const lane = (id, wildSpawns, maxVisibleWild = wildSpawns.length) => ({
  ...MAPS[id], wildSpawns, maxVisibleWild, ambience: 'none',
  walkBounds: { minX:50, minY:200, maxX:860, maxY:455 },
  spawnPoint: { x:170,y:348 }, npcs:[], displaySprites:[], easterEggs:[], portals:[],
});

for (const [left, right, x, expected, extra] of [
  [[380,310],[270,310],315,[[528,374],[414,310]]],
  [[270,310],[380,310],315,[[414,310],[528,374]]],
  [[380,310],[270,310],315,[[624,314],[414,310]], [520,379]],
  [[410,350],[520,400],565,[[288,314],[384,374]]],
]) {
  test('a narrow lane gives the edge encounter priority at ' + left + ' / ' + right + (extra ? ' with a bystander' : ''), t => {
    const spawns = [spawn('mianmianqiu', ...left), spawn('bobo', ...right, 3)];
    if (extra) spawns.push(spawn('zuandishu', ...extra));
    const map = lane('route11', spawns);
    map.walkBounds.minY = 300;
    map.walkBounds.maxY = 400;
    const b = world(t, { map });
    b.tick();
    assert.deepEqual(point(byName(b, '棉棉球')), left);
    assert.deepEqual(point(byName(b, '波波')), right);
    const original = positions(b);
    b.down('d');
    b.tick((x - 170) / 5, 5000 / 205);
    b.up('d');
    assert.deepEqual(b.api.getPlayerPos(), { x, y:348 });
    assert.deepEqual(positions(b), original, 'do not clear the lane while the player is walking');
    b.change({ disabled:true });
    b.tick(3, 250);
    assert.deepEqual(positions(b), [], 'a covered scene pauses canvas redraw until reveal');
    b.change({ disabled:false });
    b.tick();
    assert.deepEqual(point(byName(b,'棉棉球')), expected[0]);
    assert.deepEqual(point(byName(b,'波波')), expected[1]);
    if (extra) assert.deepEqual(point(byName(b,'钻地鼠')), extra);
    assert.equal(b.api.triggerFirstWild(), true);
    assert.equal(b.events.encounters[0].speciesId, 'mianmianqiu', 'sorting must preserve hit-test slots');
  });
}

// The trainer zone extends 96 world units horizontally. Probe exactly the
// limit and just inside it, separating the current patrol target from home.
for (const [stop, roll, patrol, next, caseName] of [
  [199,0.5,[293,340],[294.4,340],'target inside'],
  [196,0.5,[293,340],[293,340],'target just touches'],
  [205,0.99,[313.972,339.121],[313.469,337.814],'anchor inside'],
  [204,0.25,[300,342.8],[300,342.8],'anchor just touches'],
]) {
  test('settling respects both ends of the patrol: ' + caseName, t => {
    const b = world(t, { map: lane('route11', [spawn('mianmianqiu',300,340)]) });
    b.tick();
    b.setRandom(roll);
    b.tick(60);
    assert.deepEqual(point(byName(b,'棉棉球')), patrol);
    act(() => b.api.walkTo(stop,348));
    b.tick(Math.ceil((stop-170)/10.25));
    assert.deepEqual(b.api.getPlayerPos(), { x:stop,y:348 });
    assert.deepEqual(point(byName(b,'棉棉球')), next);
  });
}

for (const [width, roll, destination] of [[108,0.3,[298.702,343.994]], [108,0.5,[293,340]], [130,0.5,[314,340]]]) {
  test('patrol clearance reserves neighboring anchors and destinations at ' + width + ' / ' + roll, t => {
    const map = lane('route11', [spawn('mianmianqiu',300,340), spawn('bobo',300+width,340)]);
    const b = world(t, { map });
    b.tick(45);
    // A long first stride towards the neighbor makes the new target the
    // closest point. In the other cases the anchor remains closest.
    const steps = width === 130 ? [0.5,0,0.999] : [];
    b.setRandom(() => steps.shift() ?? roll);
    b.tick(20);
    assert.deepEqual(point(byName(b,'棉棉球')), destination);
    assert.deepEqual(point(byName(b,'波波')), [300+width,340]);
  });
}

for (const [gap, roll, arrivalY, after] of [
  [40,0.5,317,[343,317]],
  [60,0.75,315,[350,315]],
  [60,0.5,315,[343,315]],
  [82,0.75,337,[350,325.8]],
]) {
  test('town respawn and nearby patrols keep their own elliptical spacing at ' + gap + ' / ' + roll, t => {
    const map = lane('shanbei', [
      spawn('feifeitouling',350,255), spawn('bobo',700,255,5), spawn('nuanyingwu',350,255+gap),
    ], 2);
    const b = world(t, { map, at:{x:700,y:255} });
    b.tick();
    b.hit(byName(b,'波波'));
    assert.equal(b.events.encounters[0].speciesId, 'bobo');
    returnAfterBattle(b);
    assert.deepEqual(point(byName(b,'狒狒头领')), [350,255]);
    assert.deepEqual(point(byName(b,'暖鹦鹉')), [350,arrivalY]);
    b.setRandom(roll);
    b.tick(62);
    assert.deepEqual(point(byName(b,'暖鹦鹉')), after);
  });
}

test('reinviting reuses the first guest slot even after an earlier shiny slot became available', t => {
  const map = { ...MAPS.route11, wildSpawns: MAPS.route11.wildSpawns.map(s => ({
    ...s, shinyChance: s.speciesId === 'zuandishu' ? 1 : 0,
  })) };
  const b = world(t, { map, settings: { invitation: invite('akuyao') } });
  b.tick();
  b.hit(byName(b, '异色 钻地鼠'));
  b.until(() => b.events.encounters.length === 1);
  returnAfterBattle(b);
  const oldGuest = point(byName(b,'阿库鹞'));
  const undisturbed = point(byName(b,'哈气草'));
  b.change({ invitation: invite('baibaicao') });
  b.tick();
  assert.ok(byName(b,'百百草'));
  assert.deepEqual(point(byName(b,'哈气草')), undisturbed);
  assert.ok(oldGuest.length === 2);
  assert.equal(b.wilds().some(w => w.name.includes('阿库鹞')), false);
  assert.equal(b.art(lantern).length, 1);
});

test('Gulu appears beside the trainer’s current position when the festival is unlocked after a walk', t => {
  const b = world(t, { map: MAPS.chunlei, at: { x:480,y:405 } });
  b.tick();
  b.down('d');
  b.tick(4,5000/205);
  b.up('d');
  assert.equal(b.api.getPlayerPos().x, 500);
  assert.equal(b.art(lantern).length, 0);
  b.change({ festival: { songs:[3,3,3], watch:0, companions:[] } });
  b.tick();
  assert.equal(round(b.art(cloud)[0][5]), 638.076);
});

for (const portraitManor of [false, true]) {
  test(`manor hides p_manor_to_home from draw, hover, click, and interactNearest (${portraitManor ? 'portrait' : 'landscape'})`, t => {
    const portal = MAPS.manor.portals.find(pt => pt.id === 'p_manor_to_home');
    assert.ok(portal);
    const b = world(t, {
      map: MAPS.manor,
      at: { x: portal.x, y: MAPS.manor.walkBounds.maxY },
      settings: { tutorialStep: 6, portraitManor },
    });
    b.tick();

    // Ground portal ring and label are never drawn on the canvas.
    assert.equal(b.surface.calls('ellipse').length, 0);
    assert.equal(b.labels().some(([text]) => text.includes(portal.label)), false);

    // Map world (182, 512) into the mocked 960x560 canvas client space.
    const dx = portal.x - 480;
    const center = Math.max(-120, Math.min(120, dx));
    const clientX = portraitManor ? ((390 + center * 1.3 + (dx - center) * 0.54) / 780) * 960 : portal.x;
    const clientY = portraitManor ? ((898 + (portal.y - 348) * scale) / 1688) * 560 : portal.y;

    b.hover(clientX, clientY);
    assert.equal(b.canvas.style.cursor, 'default');
    b.tap(clientX, clientY);
    b.tick(10);
    assert.equal(b.events.portals.length, 0);

    // Space/E nearest interaction right above the hidden portal coordinates must not warp either.
    assert.equal(b.api.interactNearest(), false);
    assert.equal(b.events.portals.length, 0);

    // Visible ManorHud dock "回家" button (and cottage door in landscape) still warps home cleanly.
    const homeDock = one('button[aria-label="返回我的小屋"]');
    act(() => homeDock.click());
    assert.deepEqual(b.events.portals.map(pt => pt.id), ['p_manor_to_home']);

    if (!portraitManor) {
      const cottageDoor = one('button[aria-label="进入小屋"]');
      act(() => cottageDoor.click());
      assert.deepEqual(b.events.portals.map(pt => pt.id), ['p_manor_to_home', 'p_manor_to_home']);
    }
  });
}

test('home keeps hidden portals inactive across draw, hover, click, and interactNearest while exposing unlocked portals', t => {
  const manorPortal = MAPS.home.portals.find(pt => pt.id === 'p_home_to_manor');
  const bcPortal = MAPS.home.portals.find(pt => pt.id === 'p_home_to_bc');
  assert.ok(manorPortal && bcPortal);

  // During FTUE (tutorialStep < 6), both p_home_to_manor and p_home_to_bc are hidden and non-interactive.
  const b = world(t, {
    map: MAPS.home,
    at: { x: bcPortal.x, y: bcPortal.y },
    settings: { tutorialStep: 2 },
  });
  b.tick();
  assert.equal(b.labels().some(([text]) => text.includes('精灵庄园') || text.includes('对战中心')), false);
  for (const pt of [manorPortal, bcPortal]) {
    b.hover(pt.x, pt.y);
    assert.equal(b.canvas.style.cursor, 'default');
    b.tap(pt.x, pt.y);
  }
  b.tick(5);
  assert.equal(b.api.interactNearest(), false);
  assert.equal(b.events.portals.length, 0);

  // Post-FTUE (tutorialStep >= 6), p_home_to_manor stays hidden, while p_home_to_bc is drawn and clickable.
  b.change({ tutorialStep: 6 });
  b.tick();
  assert.equal(b.labels().some(([text]) => text.includes('精灵庄园')), false);
  assert.equal(b.labels().some(([text]) => text.includes('对战中心')), true);

  b.hover(manorPortal.x, manorPortal.y);
  assert.equal(b.canvas.style.cursor, 'default');
  b.tap(manorPortal.x, manorPortal.y);
  b.tick(5);
  assert.equal(b.events.portals.length, 0);

  b.hover(bcPortal.x, bcPortal.y);
  assert.equal(b.canvas.style.cursor, 'pointer');
  b.tap(bcPortal.x, bcPortal.y);
  b.until(() => b.events.portals.length === 1);
  assert.deepEqual(b.events.portals.map(pt => pt.id), ['p_home_to_bc']);
});

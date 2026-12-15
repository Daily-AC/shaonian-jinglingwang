import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStaticWildObstacles,
  clampToWalkBounds,
  getGuaranteedWildSpeciesIds,
  GO_QUEST_HUD_OBSTACLE,
  inRect,
  isWalkableWildPoint,
  minClearanceRatio,
  pickClearWildAnchor,
  pickRespawnWildSpawn,
  pointInPolygon,
  resolveWildSpawnAnchors,
  roadFollowerSpot,
  sampleWeightedWildSpawns,
  wildPairZone,
  WILD_PAIR_CLEARANCE_RX,
  WILD_PAIR_CLEARANCE_RY,
} from '../../../src/engine/wildSpawns.ts';
import { MAPS } from '../../../src/data/world.ts';
import { usingRolls } from './fixtures.mjs';

const point = (x, y) => ({ x, y });
const zone = (x, y, rx, ry) => ({ x, y, rx, ry });
const path = (maxX = 960, maxY = 560) => ({ minX: 0, minY: 0, maxX, maxY });
const map = (walkBounds, extra = {}) => ({
  id: 'home',
  walkBounds,
  spawnPoint: point(20, 10),
  npcs: [],
  portals: [],
  ...extra,
});
const animal = (speciesId, weight, anchor) => ({ speciesId, weight, anchor, minLevel: 2, maxLevel: 3 });

test('polygon membership includes interior points, excludes concave gaps and projects to the nearest edge', () => {
  const outline = [
    [0, 0],
    [100, 0],
    [100, 35],
    [45, 35],
    [45, 95],
    [0, 95],
  ].map(([x, y]) => point(x, y));
  for (const poly of [outline, [...outline].reverse()]) {
    assert.ok(pointInPolygon(80, 20, poly));
    assert.ok(pointInPolygon(20, 80, poly));
    assert.ok(!pointInPolygon(46, 36, poly));
    assert.ok(!pointInPolygon(20, 95, poly));
    assert.ok(pointInPolygon(0, 20, poly));
    assert.ok(!pointInPolygon(100, 20, poly));
    assert.deepEqual(clampToWalkBounds(60, 72, { ...path(), polygon: poly }), point(45, 72));
    assert.deepEqual(clampToWalkBounds(87, 37, { ...path(), polygon: poly }), point(87, 35));
  }
  const triangle = { ...path(110, 120), polygon: [point(0, 0), point(100, 0), point(0, 100)] };
  assert.equal(isWalkableWildPoint(90, 80, triangle), false);
  assert.equal(isWalkableWildPoint(10, 12, triangle), true);
  assert.deepEqual(clampToWalkBounds(95, 35, triangle), point(80, 20));
  assert.deepEqual(clampToWalkBounds(10, 20, triangle), point(10, 20));
  assert.deepEqual(clampToWalkBounds(-1, 112, triangle), point(0, 100));
  const duplicate = { ...triangle, polygon: [point(0, 100), ...triangle.polygon] };
  assert.deepEqual(clampToWalkBounds(90, 90, duplicate), point(50, 50));
  const partial = { ...triangle, polygon: [point(40, 40), point(50, 50)] };
  assert.deepEqual(clampToWalkBounds(8, 6, partial), point(8, 6));
  assert.ok(isWalkableWildPoint(8, 6, partial));
});

test('walkable boundaries are inclusive; padded obstacles and pools are not', () => {
  const bounds = { minX: 2, maxX: 102, minY: 5, maxY: 105 };
  assert.deepEqual(clampToWalkBounds(-1, 500, bounds), point(2, 105));
  assert.deepEqual(clampToWalkBounds(999, -4, bounds), point(102, 5));
  for (const [x, y] of [
    [2, 5],
    [102, 105],
    [2, 105],
    [102, 5],
  ])
    assert.ok(isWalkableWildPoint(x, y, bounds));
  for (const [x, y] of [
    [1, 5],
    [103, 5],
    [2, 4],
    [2, 106],
  ])
    assert.ok(!isWalkableWildPoint(x, y, bounds));
  const rect = { x: 35, y: 40, w: 25, h: 30 };
  assert.equal(inRect(35, 40, rect), true);
  assert.equal(inRect(34.9, 40, rect), false);
  for (const [x, y] of [
    [29, 34],
    [66, 76],
    [29, 76],
    [66, 34],
  ]) {
    assert.ok(inRect(x, y, rect, 6));
    assert.ok(!isWalkableWildPoint(x, y, { ...bounds, blocked: [rect] }));
  }
  for (const [x, y] of [
    [28, 42],
    [67, 42],
    [40, 33],
    [40, 77],
  ]) {
    assert.ok(!inRect(x, y, rect, 6));
    assert.ok(isWalkableWildPoint(x, y, { ...bounds, blocked: [rect] }));
  }
  assert.ok(!isWalkableWildPoint(15, 50, bounds, rect));
  assert.ok(isWalkableWildPoint(14, 50, bounds, rect));
  assert.ok(isWalkableWildPoint(15, 50, bounds, rect, 19));
});

test('collision resolution pushes to the closest side, breaks ties to the left and clamps after a push', () => {
  const avoid = { x: 60, y: 90, w: 60, h: 40 };
  for (const [x, y, px, py] of [
    [60, 110, 53, 110],
    [120, 110, 127, 110],
    [90, 90, 90, 83],
    [90, 130, 90, 137],
    [70, 100, 53, 100],
    [110, 120, 127, 120],
    [90, 110, 90, 83],
    [52, 110, 52, 110],
    [128, 110, 128, 110],
    [68, 82, 68, 82],
    [90, 138, 90, 138],
  ])
    assert.deepEqual(clampToWalkBounds(x, y, path(), avoid, 7), point(px, py));
  assert.deepEqual(clampToWalkBounds(70, 110, path(), avoid), point(60, 110));
  assert.deepEqual(clampToWalkBounds(60, 110, { ...path(), blocked: [avoid] }), point(54, 110));
  assert.deepEqual(
    clampToWalkBounds(3, 20, { ...path(), blocked: [{ x: 0, y: 0, w: 40, h: 40 }] }),
    point(0, 20),
  );
});

test('a route companion walks beside the trainer, swapping shoulders at portals and next to Bill', () => {
  const road = map(path(), { id: 'route11', npcs: [point(400, 260)] });
  for (const [x, y, dir, fx, fy] of [
    [95, 400, 'right', 179, 396],
    [96, 400, 'right', 12, 374],
    [150, 240, 'right', 66, 360],
    [220, 370, 'right', 136, 366],
    [247, 420, 'right', 163, 374],
    [248, 420, 'right', 164, 416],
    [806, 410, 'left', 890, 406],
    [807, 410, 'left', 723, 406],
    [484, 372, 'right', 400, 368],
    [484, 371, 'right', 568, 367],
    [560, 260, 'right', 476, 256],
    [559, 260, 'right', 643, 256],
    [316, 260, 'left', 232, 256],
  ])
    assert.deepEqual(roadFollowerSpot(road, point(x, y), dir), point(fx, fy), [x, y, dir].join());
  assert.deepEqual(roadFollowerSpot(MAPS.route11, MAPS.route11.spawnPoint, 'right'), point(86, 371));
});

test('obstacle footprints cover NPCs, portal and egg sizes, re-entry party, follower and HUD', () => {
  const party = { trainer: point(322, 410), follower: point(240, 404) };
  const lane = map(path(), {
    id: 'route11',
    npcs: [point(300, 180)],
    displaySprites: [point(22, 33)],
    easterEggs: [
      { x: 50, y: 20, w: 100, h: 80 },
      { x: 500, y: 100, w: 10, h: 20 },
    ],
    portals: [
      { x: 70, y: 90, radius: 30 },
      { x: 800, y: 333, radius: 50 },
    ],
  });
  const hud = zone(868, 442, 112, 58);
  assert.deepEqual(GO_QUEST_HUD_OBSTACLE, hud);
  assert.deepEqual(buildStaticWildObstacles(lane, point(701, 281), party), [
    zone(300, 168, 102, 108),
    zone(22, 33, 96, 68),
    zone(100, 72, 100, 80),
    zone(505, 122, 84, 74),
    zone(70, 90, 92, 66),
    zone(800, 333, 108, 82),
    zone(322, 402, 96, 115),
    zone(240, 404, 98, 118),
    zone(50, 244, 96, 113),
    zone(701, 239, 96, 94),
    hud,
  ]);
  const other = map(path(), { npcs: [point(150, 250)] });
  const ordinary = [zone(150, 206, 96, 96), zone(20, -34, 102, 98), zone(-26, -14, 82, 74), hud];
  assert.deepEqual(buildStaticWildObstacles(other, null, party), ordinary);
  assert.deepEqual(buildStaticWildObstacles({ ...other, id: 'route11' }), ordinary);
  assert.equal(WILD_PAIR_CLEARANCE_RX, 108);
  assert.equal(WILD_PAIR_CLEARANCE_RY, 82);
  assert.deepEqual(wildPairZone('route11', 123, 210), zone(123, 210, 108, 117));
  assert.deepEqual(wildPairZone('shanbei', 123, 210), zone(123, 210, 108, 82));
});

test('elliptical clearance uses the nearest occupied region, with a safe point exactly on the boundary', () => {
  const zones = [zone(50, 70, 30, 40), zone(16, 30, 20, 10)];
  assert.equal(minClearanceRatio(16, 30, zones), 0);
  assert.equal(minClearanceRatio(20, 30, zones.slice(0, 1)), Math.SQRT2);
  assert.equal(minClearanceRatio(50, 110, zones), 1);
  assert.equal(minClearanceRatio(77, 44, []), Infinity);
  const field = map(path());
  assert.deepEqual(pickClearWildAnchor(50, 110, field, zones), point(50, 110));
  assert.deepEqual(pickClearWildAnchor(-8, 700, field, []), point(0, 560));
  const pool = { x: 70, y: 80, w: 40, h: 40 };
  const dry = pickClearWildAnchor(85, 90, { ...field, hotSpringRect: pool }, []);
  assert.ok(isWalkableWildPoint(dry.x, dry.y, field.walkBounds, pool));
});

test('anchor search keeps the nearest clear location and handles crowded and very narrow maps', () => {
  // Golden placements for wide/narrow maps and the best-effort fallback when no spot clears a footprint.
  for (const [width, height, x, y, rx, ry, wantX, wantY] of [
    [120, 80, 60, 40, 45, 18, 54, 64],
    [120, 80, 60, 40, 60, 40, 30, 4],
    [121, 81, 60, 40, 60, 40, 81, 80],
    [240, 160, 100, 60, 80, 80, 166, 14],
    [540, 340, 181, 192, 50, 90, 237, 192],
    [960, 560, 300, 240, 200, 200, 118, 154],
    [960, 560, 300, 240, 1500, 1500, 934, 534],
    [120, 80, 60, 40, 500, 500, 6, 4],
    [8, 8, 4, 4, 8, 8, 4, 4],
  ]) {
    const result = pickClearWildAnchor(x, y, map(path(width, height)), [zone(x, y, rx, ry)]);
    assert.deepEqual(result, point(wantX, wantY));
  }
});

test('draws honor guaranteed slots and remove each selected entry before the next draw', (t) => {
  assert.deepEqual(getGuaranteedWildSpeciesIds('route11'), ['mianmianqiu']);
  assert.deepEqual(getGuaranteedWildSpeciesIds('shanbei'), ['feifeitouling']);
  assert.equal(getGuaranteedWildSpeciesIds('home'), undefined);
  const a = animal('first', 1),
    b = animal('second', 2),
    c = animal('third', 5);
  const pool = Object.freeze([a, b, c]);
  const take = (count, values, guaranteed) =>
    usingRolls(values, (rng) => sampleWeightedWildSpawns(pool, count, rng, guaranteed));
  assert.deepEqual(take(0, []), []);
  assert.deepEqual(take(-1, []), []);
  assert.deepEqual(sampleWeightedWildSpawns([], 1), []);
  assert.deepEqual(take(1, [], ['first', 'second']), [a]);
  assert.deepEqual(take(2, [0.9], ['absent', 'first', 'first']), [a, c]);
  assert.deepEqual(take(9, [0, 0.99], ['second']), [b, a, c]);
  assert.deepEqual(take(3, [0.125, 0.15, 0.1], []), [b, a, c]);
  assert.deepEqual(take(3, [0.375, 0.5, 0]), [c, b, a]);
  assert.deepEqual(take(3, [0.124, 0.99, 0.5]), [a, c, b]);
  t.mock.method(Math, 'random', () => 0.5);
  assert.deepEqual(sampleWeightedWildSpawns(pool, 1), [c]);
});

test('zero and invalid weights only participate in uniform fallback, including edge RNG values', () => {
  const unwanted = [animal('bad', NaN), animal('empty', 0), animal('below', -10), animal('infinite', Infinity)];
  const wanted = animal('active', 2);
  for (const roll of [0, -1, NaN, Infinity, 0.5, 1, 2]) {
    assert.deepEqual(
      sampleWeightedWildSpawns([...unwanted, wanted, ...unwanted], 1, () => roll),
      [wanted],
    );
  }
  for (const [roll, index] of [
    [-1, 0],
    [NaN, 0],
    [Infinity, 0],
    [0, 0],
    [0.25, 1],
    [0.5, 2],
    [0.99, 3],
    [1, 3],
    [2, 3],
  ]) {
    assert.deepEqual(
      sampleWeightedWildSpawns(unwanted, 1, () => roll),
      [unwanted[index]],
    );
  }
});

test('replacement spawns prefer a fresh species, then an unseen one, before recycling the pool', (t) => {
  const a = animal('a', 1),
    b = animal('b', 1),
    c = animal('c', 1);
  const pick = (visible, defeated, roll = 0) =>
    pickRespawnWildSpawn([a, b, c], new Set(visible), defeated, () => roll);
  assert.equal(pickRespawnWildSpawn([], new Set()), null);
  assert.equal(pick(['a'], 'b'), c);
  assert.equal(pick(['a', 'c'], 'b'), b);
  assert.equal(pick(['a'], null), b);
  assert.equal(pick(['a', 'b', 'c'], 'a'), a);
  assert.equal(pick(['a', 'b', 'c'], 'a', 0.95), c);
  t.mock.method(Math, 'random', () => 0);
  assert.equal(pickRespawnWildSpawn([a, b, c], new Set(['a'])), b);
});

test('unanchored slots spread across the road and reset vertical pattern after five; explicit zero survives', () => {
  const field = map(path(1800, 500), { spawnPoint: point(-200, -200) });
  const many = 'abcdef'.split('').map((id) => animal(id, 1));
  const result = resolveWildSpawnAnchors(field, many);
  assert.deepEqual(
    result.map((p) => p.speciesId),
    ['a', 'b', 'c', 'd', 'e', 'f'],
  );
  assert.deepEqual(
    result.map((p) => p.x),
    [150, 450, 750, 1050, 1350, 1650],
  );
  assert.deepEqual(
    result.map((p) => p.y),
    [140, 360, 170, 380, 240, 140],
  );
  assert.deepEqual(resolveWildSpawnAnchors(field, [animal('zero', 1, point(0, 0))]), [
    { speciesId: 'zero', x: 0, y: 0 },
  ]);
  assert.deepEqual(resolveWildSpawnAnchors(field, []), []);
});

test('route 11 re-entry keeps every wild hitbox apart from both trainer and follower', () => {
  const road = MAPS.route11;
  for (const facing of ['left', 'right']) {
    const party = { trainer: road.spawnPoint, follower: roadFollowerSpot(road, road.spawnPoint, facing) };
    const chosen = road.wildSpawns.slice(0, road.maxVisibleWild);
    const anchors = resolveWildSpawnAnchors(road, chosen, null, party);
    assert.deepEqual(
      anchors.map((p) => p.speciesId),
      chosen.map((p) => p.speciesId),
    );
    const obstacles = buildStaticWildObstacles(road, null, party);
    for (const { x, y } of anchors) {
      assert.ok(isWalkableWildPoint(x, y, road.walkBounds));
      assert.ok(minClearanceRatio(x, y, obstacles) >= 0.99);
      obstacles.push(wildPairZone(road.id, x, y));
    }
  }
});

test('walk edges are deterministic at a corner, a diagonal and an equidistant cutout', () => {
  const polygon = [point(0, 0), point(100, 0), point(100, 35), point(45, 35), point(45, 95), point(0, 95)];
  assert.equal(pointInPolygon(44, 35, polygon), true);
  assert.equal(pointInPolygon(45, 35, polygon), false);
  assert.equal(pointInPolygon(-1, 0, polygon), false);
  assert.equal(pointInPolygon(-1, 35, polygon), false);
  assert.equal(pointInPolygon(75, 25, [point(0, 0), point(100, 0), point(0, 100)]), true);
  assert.deepEqual(clampToWalkBounds(55, 45, { ...path(100, 100), polygon }), point(55, 35));
});

test('a single nearby NPC is enough to change shoulders, but an empty lane never forces a swap', () => {
  const companion = (npcs) => roadFollowerSpot(map(path(), { id: 'route11', npcs }), point(450, 320), 'right');
  assert.deepEqual(companion([]), point(366, 316));
  assert.deepEqual(companion([point(770, 322), point(367, 328)]), point(534, 316));
});

test('a free radial boundary is preferred to a farther one, even when the anchor is on the map edge', () => {
  assert.deepEqual(pickClearWildAnchor(0, 0, map(path(60, 0)), [zone(0, 0, 28, 50)]), point(28, 0));
  // The first open shoulder on a narrow north/south passage is down the screen.
  const passage = map({ minX: 110, maxX: 120, minY: 110, maxY: 190 });
  assert.deepEqual(pickClearWildAnchor(115, 150, passage, [zone(115, 150, 1000, 20)]), point(115, 172));
});

test('a crowded path prefers the closest point within clearance tolerance; translating the map preserves placement', () => {
  // With just eight pixels of vertical space, the only grid candidates
  // in this lane are six pixels from either end, both on the centerline.
  for (const offset of [0, 110]) {
    const lane = map({ minX: offset, maxX: offset + 36, minY: offset, maxY: offset + 8 });
    for (const [trainerX, center, radius, expected] of [
      [19, 18, 1000, 30],
      [17, 18, 1000, 6],
      [18, 18, 1000, 6],
      [18, 18, 2400, 18],
      [22, 22, 1600, 30],
    ]) {
      const obstacle = zone(offset + center, offset + 4, radius, 110);
      assert.deepEqual(
        pickClearWildAnchor(offset + trainerX, offset + 4, lane, [obstacle]),
        point(offset + expected, offset + 4),
      );
    }
  }
  const field = map({ minX: 150, maxX: 750, minY: 90, maxY: 390 });
  const placed = resolveWildSpawnAnchors(field, [animal('east', 1), animal('west', 1)]);
  assert.deepEqual(placed, [
    { speciesId: 'east', x: 300, y: 174 },
    { speciesId: 'west', x: 600, y: 306 },
  ]);
});

test('even an overflowing combined weight must return an existing spawn and stop at pool size', () => {
  const a = animal('a', Number.MAX_VALUE),
    b = animal('b', Number.MAX_VALUE);
  assert.deepEqual(
    sampleWeightedWildSpawns([a, b], 3, () => 0.5),
    [b, a],
  );
});

test('an empty map or a disabled spawn budget does not load any candidate or guaranteed species', () => {
  let reads = 0;
  const lazy = [];
  Object.defineProperty(lazy, 0, {
    get() {
      reads++;
      return animal('bobo', 1);
    },
  });
  const guaranteed = [];
  Object.defineProperty(guaranteed, 0, {
    get() {
      reads++;
      return 'bobo';
    },
  });
  assert.deepEqual(sampleWeightedWildSpawns(lazy, 0, Math.random, guaranteed), []);
  assert.deepEqual(sampleWeightedWildSpawns([], 1, Math.random, guaranteed), []);
  assert.equal(reads, 0);
});

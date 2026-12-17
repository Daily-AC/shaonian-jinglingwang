#!/usr/bin/env node
// Run after an origin-only build. EXP1_QA selects an external screenshot directory.
// EXP1_LEGACY may point at a synthetic SNJW fixture emitted by the previous client.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { createAppServer } from '../server/app.ts';
import { CONTENT_TYPE_DELTA_BIN, CONTENT_TYPE_SNAPSHOT_BIN, sanitizeMapId, validateSaveSlotPayload } from '../shared/protocol.ts';
import {
  applyAuthoritativeOverrides,
  applyDelta,
  decodeSnapshot,
  encodeDelta,
  encodeSnapshot,
  enforceServerOwnedFields,
  getDefaultDictionary,
} from '../shared/saveCodec/index.ts';
import { createFreshSave } from '../src/engine/save.ts';
import { createSpriteInstance } from '../src/engine/core.ts';
import { MAPS, TOUR_GYMS } from '../src/data/world.ts';
import { SPECIES } from '../src/data/sprites.ts';
import { SKILLS } from '../src/data/skills.ts';
import { FULL_DEX_BY_ID } from '../src/data/fullDexArchive.ts';
import { ARENAS, ISLAND_ART, ISLAND_IDS, islandBadge, islandChartFiles, islandFiles, LEADERS } from '../src/data/exp1Assets.ts';
import { AWAKENINGS, EXP1_SPECIES } from '../src/data/exp1Species.ts';
import { arena, canVisit, TOUR_BADGES } from '../src/data/exp1World.ts';
import { applyTour, constellation, dayAt, dreamAt, rareAt, sequenceFor } from '../src/engine/islandTour.ts';
import { classifyAsset } from '../vite.config.ts';
import { getClientLegalSkillPool } from '../src/features/pvp/pvpCopy.ts';
import { getLegalSkillPool } from '../server/pvp/roster.ts';
import {
  buildStaticWildObstacles,
  isWalkableWildPoint,
  minClearanceRatio,
  resolveWildSpawnAnchors,
  wildPairZone,
} from '../src/engine/wildSpawns.ts';
import { checkBrowser } from './verify-exp1-browser.mjs';

const now = Date.UTC(2026, 5, 9, 2);
const old = process.env.EXP1_LEGACY
  ? decodeSnapshot(fs.readFileSync(process.env.EXP1_LEGACY)).save
  : createFreshSave(0, '巡礼测试', 'M', '0001 源深镇', 'huoxintu', '10000001');
assert.equal(old.v4, undefined);
assert.equal(validateSaveSlotPayload(old, 0).ok, true);
const round = (save) => decodeSnapshot(encodeSnapshot(save).frame).save;
assert.equal(encodeSnapshot(round(old)).stateHashHex, encodeSnapshot(old).stateHashHex);
const save = { ...structuredClone(old), badges: [...TOUR_BADGES] };
const visited = new Set(['home']);
for (const id of visited) {
  for (const p of MAPS[id].portals) {
    const { minX, maxX, minY, maxY } = MAPS[p.targetMap].walkBounds;
    if (p.id.startsWith('tour_')) {
      assert.ok(p.targetX >= minX && p.targetX <= maxX && p.targetY >= minY && p.targetY <= maxY, p.id);
      assert.ok(MAPS[p.targetMap].portals.some((back) => back.targetMap === id));
    }
    visited.add(p.targetMap);
  }
}
assert.equal(ISLAND_IDS.length, 19);
for (const id of ISLAND_IDS) {
  assert.ok(visited.has(id), id);
  const map = MAPS[id];
  assert.equal(map.bgImage, './assets/maps/map_' + id + '.jpg');
  assert.ok(ARENAS.some((name) => arena(map) === './assets/maps/battle_' + name + '.jpg'));
  for (const point of [map.spawnPoint, ...map.portals, ...map.npcs]) {
    assert.ok(isWalkableWildPoint(point.x, point.y, map.walkBounds), 'off ground: ' + id);
  }
  const zones = buildStaticWildObstacles(map);
  const sites = resolveWildSpawnAnchors(map, map.wildSpawns.slice(0, map.maxVisibleWild));
  assert.equal(sites.length, map.maxVisibleWild);
  for (const site of sites) {
    assert.ok(isWalkableWildPoint(site.x, site.y, map.walkBounds));
    assert.ok(minClearanceRatio(site.x, site.y, zones) >= 1, 'overlap: ' + id);
    zones.push(wildPairZone(id, site.x, site.y));
  }
  assert.equal(sanitizeMapId(id), id);
  assert.equal(validateSaveSlotPayload({ ...save, mapId: id }, 0).ok, true);
  assert.equal(canVisit(id, [...TOUR_BADGES.slice(0, 4), 'badge_elite_earth']), false);
  for (const w of MAPS[id].wildSpawns) assert.ok(SPECIES[w.speciesId], w.speciesId);
}
assert.equal(TOUR_GYMS.length, 7);
for (const g of TOUR_GYMS) {
  assert.ok(MAPS[g.mapId].npcs.some((n) => n.action === 'gym' && n.gymId === g.id));
  assert.equal(g.badgeId, TOUR_BADGES[g.order - 1]);
  assert.equal(g.npcKey, LEADERS[g.order - 6]);
  assert.equal(islandBadge(g.badgeId), './assets/v2/badges/' + g.badgeId + '.png');
  assert.ok(!canVisit(g.mapId, TOUR_BADGES.slice(0, g.order - 2)));
  assert.ok(canVisit(g.mapId, TOUR_BADGES.slice(0, g.order - 1)));
  assert.equal(g.team.at(-1).speciesId, g.aceSpeciesId);
  assert.ok(g.team.length >= 3);
  for (const m of g.team) {
    assert.ok(SPECIES[m.speciesId]);
    assert.ok(createSpriteInstance(m.speciesId, m.level).skillIds.some((id) => SKILLS[id].power > 0));
  }
}
console.log('PASS 19 reachable maps, gates and 7 gym rosters');
const dict = getDefaultDictionary();
assert.equal(dict.dexBitmapBits, 2048);
assert.equal(EXP1_SPECIES.length, 40);
assert.equal(dict.numIdToSpecies(522), 'zhugeliang');
assert.equal(SPECIES.zhugeliang.dexId, 522);
assert.equal(SPECIES.xueshenwei.dexId, 543);
assert.deepEqual(SPECIES.xueshenwei.starTier, { metal: 'gold', stars: 1, label: '黄金1星' });
assert.deepEqual(Object.values(SPECIES).filter((s) => s.dexId === 543).map((s) => s.id), ['xueshenwei']);
// Do not reuse a currently unassigned Epoch 1 bit. Old readers reject it.
assert.equal(dict.numIdToSpecies(543), undefined);
assert.equal(dict.speciesToNumId('xueshenwei'), undefined);
const { anchors } = JSON.parse(fs.readFileSync('src/v2/data/spriteAnchors.json', 'utf8'));
for (const s of EXP1_SPECIES) {
  assert.equal(s.spriteKey, ISLAND_ART[s.id]);
  const anchor = anchors['./assets/sprites/' + s.spriteKey + '.png'];
  assert.equal(anchor.width, 440);
  assert.equal(anchor.height, 440);
  assert.ok(anchor.feetAnchor.y > anchor.opticalCenter.y);
  if (s.dexId <= 488) {
    assert.equal(FULL_DEX_BY_ID[s.dexId].playableKey, s.id);
    assert.equal(dict.speciesToNumId(s.id), s.dexId);
  } else assert.equal(s.id, 'xueshenwei');
  for (const e of s.learnset) assert.ok(SKILLS[e.skillId], s.id + ' ' + e.skillId);
  for (const lv of [1, 100]) assert.deepEqual(new Set(getClientLegalSkillPool(s.id, lv)), new Set(getLegalSkillPool(s.id, lv)));
  assert.ok(fs.existsSync('public/assets/sprites/' + s.spriteKey + '.png'));
  save.storage.push(createSpriteInstance(s.id, 64, { caughtMap: 'route19' }));
}
const ids = Array.from({ length: 600 }, (_, i) => dict.numIdToSpecies(i + 1) ?? 'hole_' + (i + 1));
ids.push('x1001', 'x2000', 'xueshenwei', 'unknown_4097');
save.seenSpecies = [...ids];
save.caughtSpecies = [...ids];
save.mapId = 'route14';
const play = (s, ms = now, extra = {}) => applyTour(s, { map: s.mapId, period: dayAt(ms), ...extra }, ms);
assert.ok(play(save));
const snapshot = round(save);
const patch = applyDelta(old, encodeDelta(old, save, { expectedVersion: 1 }).frame).save;
for (const decoded of [snapshot, patch]) {
  assert.deepEqual(new Set(decoded.caughtSpecies), new Set(ids));
  assert.deepEqual(new Set(decoded.seenSpecies), new Set(ids));
  assert.deepEqual(decoded.storage.map((x) => x.speciesId), save.storage.map((x) => x.speciesId));
  assert.equal(encodeSnapshot(decoded).stateHashHex, encodeSnapshot(save).stateHashHex);
  assert.deepEqual(decoded.v4.island, save.v4.island);
  assert.equal(validateSaveSlotPayload(decoded, 0).ok, true);
}
const modified = structuredClone(snapshot);
assert.ok(play(modified));
const delta = encodeDelta(snapshot, modified, { expectedVersion: 2 }).frame;
assert.equal(applyDelta(snapshot, delta).save.v4.island.tree, 2);
assert.equal(applyDelta(snapshot, delta, { enforceServerOwned: true }).save.v4.island.tree, 1);
const missing = structuredClone(snapshot);
delete missing.v4.island;
const restore = enforceServerOwnedFields(missing, snapshot);
assert.equal(applyAuthoritativeOverrides(missing, restore.overrides).v4.island.tree, 1);
modified.v4.island.tree = 4;
assert.equal(validateSaveSlotPayload(modified, 0).ok, false);
console.log('PASS old saves, 40 new species, 1..600 + overflow, SNJW/SNJD, server counters');

for (const [i, [base, mega]] of AWAKENINGS.entries()) {
  const s = structuredClone(old);
  const pet = createSpriteInstance(base, 60, { friendship: 4 });
  s.mapId = 'route19';
  s.party.push(pet);
  s.badges = [...TOUR_BADGES];
  const cmd = { uid: pet.uid, sequence: sequenceFor(i) };
  assert.equal(play(s, now, cmd), null);
  pet.friendship = 5;
  assert.equal(play(s, now, { ...cmd, sequence: '0000' }), null);
  s.badges = TOUR_BADGES.slice(0, i);
  assert.equal(play(s, now, cmd), null);
  s.badges = [...TOUR_BADGES];
  assert.equal(play(s, now, cmd).evolved, mega);
  assert.equal(round(s).party.at(-1).speciesId, mega);
  assert.equal(play(s, now, cmd), null);
  assert.equal(s.v4.island.awakened, 1 << i);
}
assert.equal(new Set(Array.from({ length: 12 }, (_, i) => dreamAt(now + i * 3600000).map)).size, 12);
const dm = dreamAt(now);
const s = { ...structuredClone(save), mapId: dm.map };
for (let i = 0; i < 3; i++) assert.equal(play(s, now, { period: dm.step }).species, dm.species);
assert.equal(play(s, now, { period: dm.step }), null);
for (const [id, cap] of [['route14', 3], ['route16', 1], ['route18', 1], ['route20', 1], ['route21', 3], ['route22', 4]]) {
  const t = { ...structuredClone(old), badges: [...TOUR_BADGES], mapId: id };
  for (let j = 0; j < cap; j++) {
    const res = play(t);
    assert.ok(res, id);
    if (res.species) assert.ok(SPECIES[res.species]);
    if (id === 'route20') assert.ok(res.bounty);
    if (id === 'route22') assert.equal(res.level, 62);
  }
  if (id === 'route22') continue;
  if (id === 'route14') assert.equal(t.pearls - old.pearls, 360);
  if (id === 'route21') assert.equal(t.v4.island.fossils, 1);
  assert.equal(play(round(t)), null);
  assert.equal(play(t, now - 86400000), null);
  if (id === 'route18') assert.equal(play(t, now + 86400000), null);
  assert.ok(play(t, now + 86400000 * (id === 'route18' ? 7 : 1)));
}
for (let m = 0; m < 12; m++) assert.ok(SPECIES[constellation(Date.UTC(2026, m, 10)).species]);
assert.notEqual(rareAt(now), rareAt(now + 7 * 86400000));
assert.ok(MAPS.route22.wildSpawns.every((w) => w.minLevel === 55 && w.maxLevel === 62));
console.log('PASS 12 awakenings, dream rotation, 6 roads, duplicate limits, calendar rollovers');

const dir = path.resolve('dist');
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'assets-manifest.json'), 'utf8'));
const files = fs.readdirSync(path.join(dir, 'assets'));
const expected = [...islandFiles(), 'audio/bgm_route.mp3', 'audio/bgm_town.mp3'];
assert.equal(new Set(expected).size, 79);
expected.push(...islandChartFiles());
assert.equal(new Set(expected).size, 92);
const chart = JSON.parse(fs.readFileSync('src/v2/data/islandChart.json', 'utf8'));
assert.deepEqual(new Set(Object.keys(chart)),new Set(ISLAND_IDS));
for (const id of ISLAND_IDS) {
  const {x,y}=chart[id];
  assert.ok(x>0 && x<1280 && y>0 && y<720, id);
}
for (const f of expected) {
  const [group, ...rel] = f.split('/');
  assert.equal(classifyAsset(group, rel.join('/'), path.basename(f)).pack, 'ondemand', f);
}
assert.equal(classifyAsset('sprites', 'huoxintu.png', 'huoxintu.png').pack, 'boot');
const installed = expected.filter((f) => fs.existsSync('public/assets/' + f));
assert.equal(installed.length, expected.length);
for (const file of installed) assert.equal(manifest.entries.find((e) => e.path === './assets/' + file)?.pack, 'ondemand', file);
for (const name of ['DreamSpaceV2', 'MegaAwakeningV2', 'RouteSpecialV2', 'IslandHost']) {
  assert.ok(files.some((f) => f.startsWith(name + '-') && f.endsWith('.js')), name);
}
const entry = fs.readFileSync('dist/index.html', 'utf8').match(/assets\/(index-[\w-]+\.js)/)[1];
for (const [file, baseline] of [[entry, 91127], [files.find((f) => /^v1Boot-.*\.js$/.test(f)), 312746]]) {
  const bytes = zlib.gzipSync(fs.readFileSync(path.join(dir, 'assets', file))).length;
  assert.ok(bytes <= baseline + 8000, file + ' over budget: ' + bytes);
  console.log('PASS gzip', file, bytes);
}
console.log('PASS independent chunks, 92 ondemand classifications, installed files:', installed.length);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exp1-'));
const app = createAppServer({
  dbPath: path.join(tmp, 'qa.sqlite'),
  spoolDir: path.join(tmp, 'spool'),
  distDir: dir,
  rateLimitMax: 500,
});
try {
  const { url } = await app.listen(0, '127.0.0.1');
  const username = 'tour_' + randomUUID().slice(0, 8);
  const password = randomUUID();
  let headers = { 'Content-Type': 'application/json' };
  const post = (path, body) => fetch(url + path, { method: 'POST', headers, body: JSON.stringify(body) });
  const reg = await post('/api/auth/register', { username, password });
  assert.equal(reg.status, 201);
  const user = await reg.json();
  headers.Authorization = 'Bearer ' + user.token;
  const created = await post('/api/save/0/create', {
    playerName: '环岛旅人',
    gender: 'M',
    serverName: '0001 源深镇',
    starterId: 'huoxintu',
  });
  assert.equal(created.status, 201);
  const base = await created.json();
  const next = {
    ...base.save,
    badges: [...TOUR_BADGES],
    mapId: 'route14',
    storage: save.storage,
    seenSpecies: ids,
    caughtSpecies: ids,
  };
  const sn = encodeSnapshot(next);
  const put = await fetch(url + '/api/save/0', {
    method: 'PUT',
    headers: {
      ...headers,
      'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
      'X-Expected-Version': String(base.version),
      'X-State-Hash': sn.stateHashHex,
    },
    body: sn.frame,
  });
  assert.equal(put.status, 200);
  let { version } = await put.json();
  const cmd = () =>
    post('/api/actions/island', { map: 'route14', slotIndex: 0, expectedVersion: version, period: dayAt(Date.now()) });
  const pair = await Promise.all([cmd(), cmd()]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  const first = await pair.find((r) => r.ok).json();
  assert.equal(first.save.v4.island.tree, 1);
  version = first.version;
  const edited = structuredClone(first.save);
  delete edited.v4.island;
  const patch = await fetch(url + '/api/save/0', {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
    body: encodeDelta(first.save, edited, { expectedVersion: version }).frame,
  });
  assert.equal(patch.status, 200);
  version = (await patch.json()).version;
  for (let i = 2; i <= 3; i++) {
    const response = await cmd();
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.save.v4.island.tree, i);
    version = data.version;
  }
  assert.equal((await cmd()).status, 409);
  const login = await post('/api/auth/login', { identifier: username, password });
  assert.equal(login.status, 200);
  headers.Authorization = 'Bearer ' + (await login.json()).token;
  const read = await fetch(url + '/api/save/0', {
    headers: { ...headers, Accept: CONTENT_TYPE_SNAPSHOT_BIN },
  });
  assert.equal(read.status, 200);
  const saved = decodeSnapshot(new Uint8Array(await read.arrayBuffer())).save;
  assert.equal(saved.v4.island.tree, 3);
  assert.equal(saved.pearls, next.pearls + 360);
  assert.deepEqual(new Set(saved.caughtSpecies), new Set(ids));
  console.log('PASS SQLite HTTP PUT, CAS conflict, SNJD restoration, daily cap and relogin');
  const partner = createSpriteInstance('xueweishi', 100, { friendship: 1 });
  const lab = { ...saved, mapId: 'route19', party: [...saved.party, partner] };
  const toLab = await fetch(url + '/api/save/0', {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': CONTENT_TYPE_DELTA_BIN },
    body: encodeDelta(saved, lab, { expectedVersion: version }).frame,
  });
  assert.equal(toLab.status, 200);
  const action = await post('/api/actions/island', {
    map: 'route19',
    uid: partner.uid,
    sequence: sequenceFor(10),
    slotIndex: 0,
    expectedVersion: (await toLab.json()).version,
    period: dayAt(Date.now()),
  });
  assert.equal(action.status, 200);
  const evolved = (await action.json()).save;
  assert.equal(evolved.party.at(-1).speciesId, 'xueshenwei');
  const reloaded = await fetch(url + '/api/save/0', { headers: { ...headers, Accept: CONTENT_TYPE_SNAPSHOT_BIN } });
  assert.equal(reloaded.status, 200);
  const labSave = decodeSnapshot(new Uint8Array(await reloaded.arrayBuffer())).save;
  assert.equal(labSave.party.at(-1).speciesId, 'xueshenwei');
  assert.equal(labSave.party.at(-1).uid, partner.uid);
  assert.ok(labSave.caughtSpecies.includes('zhugeliang'));
  assert.ok(labSave.caughtSpecies.includes('xueshenwei'));
  assert.equal(labSave.v4.island.awakened, 1 << 10);
  assert.equal(labSave.v4.island.tree, 3);
  console.log('PASS HTTP lab evolution, overflow species and prior quota persisted');
  await checkBrowser(url, tmp);
} finally {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 4 });
}

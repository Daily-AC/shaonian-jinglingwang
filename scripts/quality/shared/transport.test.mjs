import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FEEDBACK_MAX_IMAGE_BYTES, FEEDBACK_MAX_IMAGES, PRIVATE_SOLO_MAPS,
  PVP_MAX_EV_SINGLE, PVP_MAX_EV_TOTAL, PVP_MAX_IV, PVP_RECONNECT_GRACE_MS, PVP_TURN_TIMEOUT_MS,
  STAGE_HEIGHT, STAGE_WIDTH, TELEMETRY_FUNNEL_STEPS, VALID_FEEDBACK_CATEGORIES, VALID_LEADERBOARD_KINDS,
  VALID_MAP_IDS, VALID_MILESTONE_MAIL_KEYS, VALID_PVP_MODES, VALID_QUOTA_ACTIVITY_KEYS, VALID_QUOTA_POLICY_MODES,
  VALID_SERVER_TIMER_KINDS, VALID_TELEMETRY_EVENTS,
  clampCoord, isFeedbackCategory, isLeaderboardKind, isMilestoneMailRefKey, isPrivateSoloMap, isServerTimerKind,
  isTelemetryEventName, parseClientWsMessage, sanitizeAvatar, sanitizeChatText, sanitizeMapId, sanitizeNickname,
  sanitizeServerName, sanitizeTimerRefKey,
} from '../../../shared/protocol.ts';

const avatar = { gender: 'F', costumeId: 'cool_guy', followerSpeciesId: 'huoxintu', followerShiny: true };
const plain = { gender: 'M', costumeId: 'starter_cap', followerSpeciesId: null, followerShiny: false };
const place = { mapId: 'route11', x: 123.45, y: 43.21, facing: 'left', dirY: 'b', moving: true };
const parse = data => parseClientWsMessage(JSON.stringify(data));

test('wire data includes every supported scene, game mode, quota activity and event family', () => {
  const words = text => text.split(' ');
  assert.deepEqual([STAGE_WIDTH, STAGE_HEIGHT, FEEDBACK_MAX_IMAGES, FEEDBACK_MAX_IMAGE_BYTES], [960, 560, 3, 819200]);
  assert.deepEqual([PVP_MAX_EV_SINGLE, PVP_MAX_EV_TOTAL, PVP_MAX_IV, PVP_TURN_TIMEOUT_MS, PVP_RECONNECT_GRACE_MS], [255, 510, 31, 20000, 30000]);
  assert.deepEqual([...VALID_MAP_IDS], words('home manor route11 shanbei gym_victory lanxing qijie chunlei gym_forest route15 eco_bamboo eco_ice battle_center gym_steel shenshou saifan route14 xiying route16 baijin gym_wave route18 kongzhi route19 yuandu gym_fighter route20 shenyang gym_bug route21 feixue feixue_suburb route22 longdong'));
  assert.deepEqual([...PRIVATE_SOLO_MAPS], ['home', 'manor']);
  assert.deepEqual([...VALID_PVP_MODES], ['ranked_fair', 'casual_free']);
  assert.deepEqual([...VALID_QUOTA_POLICY_MODES], words('unlimited daily_cap weekly_cap'));
  assert.deepEqual([...VALID_QUOTA_ACTIVITY_KEYS], words('summon_free hunt_feast ev_wheel hotspring king_road_300k constellation daily_signin thermometer illusion iv_upgrade nature_roll quiz_round bill_blessing flip_card dream_space monkey_gift daily_activity_chest honor_vip_sign quwan_times_star'));
  assert.deepEqual(TELEMETRY_FUNNEL_STEPS, words('splash_view register_ok login_ok starter_pick ftue_step map_enter battle_start battle_win battle_catch'));
  for (const [items, valid, expected] of [
    [VALID_TELEMETRY_EVENTS, isTelemetryEventName, 'splash_view register_ok login_ok starter_pick ftue_step battle_start battle_win battle_catch battle_defeat map_enter summon_use hotspring_start hotspring_done hunt_roll client_error feedback_open modal_open modal_close pvp_queue pvp_match_end pvp_disconnect quota_hit asset_cdn_pick asset_fallback perf_sample'],
    [VALID_SERVER_TIMER_KINDS, isServerTimerKind, 'farm_plot egg_hatch hotspring_soak'],
    [VALID_LEADERBOARD_KINDS, isLeaderboardKind, 'power pokedex tower honor'],
    [VALID_FEEDBACK_CATEGORIES, isFeedbackCategory, 'ui bug suggestion praise archaeology'],
    [VALID_MILESTONE_MAIL_KEYS, isMilestoneMailRefKey, 'welcome_yuanshen legend_clear_meicaolu weather_wins_3 weather_wins_6 weather_wins_9'],
  ]) {
    assert.deepEqual([...items], words(expected));
    for (const value of items) assert.equal(valid(value), true);
    for (const value of [null, [], 1, 'other', expected.toUpperCase()]) assert.equal(valid(value), false);
  }
  for (const item of VALID_MAP_IDS) {
    assert.equal(sanitizeMapId(item), item);
    assert.equal(isPrivateSoloMap(item), item === 'home' || item === 'manor');
  }
  for (const item of [null, undefined, false, 0, 'Home', ' manor ', 'not-a-map']) {
    assert.equal(isPrivateSoloMap(item), false);
    assert.equal(sanitizeMapId(item), null);
  }
});

test('protocol strings bound Unicode names, map chat and timer references without splitting surrogate pairs', () => {
  for (const value of [null, 0, ' ', '\r\n', '\u0000']) {
    assert.equal(sanitizeNickname(value), '小精灵师');
    assert.equal(sanitizeNickname(value, 'name'), 'name');
    assert.equal(sanitizeServerName(value), null);
    assert.equal(sanitizeChatText(value), null);
  }
  const input = '  A\tB\nC\rD   E\u0000F\u007fG  ';
  assert.equal(sanitizeNickname(input), 'ABCD EFG');
  assert.equal(sanitizeServerName(input), 'A B C D EFG');
  assert.equal(sanitizeChatText(input), 'A B C D EFG');
  for (const [sanitize, size] of [[sanitizeNickname, 12], [sanitizeServerName, 40], [sanitizeChatText, 80]]) {
    assert.equal(sanitize('🌊'.repeat(size + 1)), '🌊'.repeat(size));
    assert.equal(sanitize('  甲   乙  丙 '), '甲 乙 丙');
  }
  assert.equal(sanitizeChatText('asb sba USB sb SB 1sB2'), 'asb sba USB *** *** 1***2');
  for (const bad of ['nmsl', 'fuck', 'shit', '操你', '傻逼', '他妈', '妈的', '去死', '废物', '滚蛋']) {
    assert.equal(sanitizeChatText('好' + bad + ' ' + bad.toUpperCase()), '好*** ***');
  }
  for (const value of ['X', 'A-z_012:4', 'x'.repeat(64)]) assert.equal(sanitizeTimerRefKey(' ' + value + ' '), value);
  for (const invalid of [null, 0, '', 'x'.repeat(65), '.abc', 'abc.', 'a:b/', 'x y']) {
    assert.equal(sanitizeTimerRefKey(invalid), null);
  }
});

test('avatars retain only supported public fields and safe identifiers', () => {
  for (const invalid of [null, [], 0, 'x', {}]) assert.deepEqual(sanitizeAvatar(invalid), plain);
  assert.deepEqual(sanitizeAvatar({ ...avatar, accountId: 35, rating: 4000 }), avatar);
  for (const id of ['x', 'A-z_9', 'x'.repeat(40)]) {
    assert.deepEqual(sanitizeAvatar({ costumeId: id, followerSpeciesId: id }), { ...plain, costumeId: id, followerSpeciesId: id });
  }
  for (const id of [false, 0, '', 'x'.repeat(41), '/a', 'b/', 'bad.id']) {
    assert.deepEqual(sanitizeAvatar({ gender: 'x', costumeId: id, followerSpeciesId: id }), plain);
  }
  assert.equal(sanitizeAvatar({ followerShiny: 'yes' }).followerShiny, true);
  for (const [x, wanted] of [[null, 0], [NaN, 0], [Infinity, 0], ['3', 0], [-1, 0],
    [0, 0], [-0, 0], [1.236, 1.24], [9.998, 10], [10, 10], [22, 10]]) assert.equal(clampCoord(x, 10), wanted);
});

test('byte and JSON gates reject malformed frames before dispatch, including malformed binary input', () => {
  assert.equal(clampCoord(5.123, 5.123), 5.123);
  const ping = { type: 'ping', ts: 0.25 };
  const packet = JSON.stringify(ping);
  const exact = packet.padEnd(16384);
  assert.deepEqual(parseClientWsMessage(exact), ping);
  assert.deepEqual(parseClientWsMessage(Buffer.from(exact)), ping);
  assert.deepEqual(parseClientWsMessage(new TextEncoder().encode(exact)), ping);
  assert.equal(parse({ type: 'unknown', ts: 1 }), null);
  assert.equal(parseClientWsMessage(exact + ' '), null);
  const mixed = JSON.stringify({ ...ping, note: '灯'.repeat(5500) });
  assert.ok(mixed.length < 16384 && Buffer.byteLength(mixed) > 16384);
  assert.equal(parseClientWsMessage(mixed), null);
  for (const raw of ['', ' ', '{', 'null', '1', '[]', 'true', '{}', Buffer.of(255, 254),
    '{"type":"unknown"}', '{"type":"ping","ts":1e400}', '{"type":"ping","ts":"1"}']) {
    assert.equal(parseClientWsMessage(raw), null);
  }
});

test('join, wardrobe and presence messages accept old and new fields and drop invalid slot hints', () => {
  for (const base of [
    { type: 'join_map', ...place, nickname: '星', avatar },
    { type: 'update_avatar', nickname: '星', avatar }, { type: 'set_presence' },
  ]) {
    assert.deepEqual(parse({ ...base, private: 'ignored' }), base);
    assert.deepEqual(parse({ ...base, slotIndex: '2', serverName: ' 测试\n服 ' }),
      { ...base, slotIndex: 2, serverName: '测试 服' });
    assert.deepEqual(parse({ ...base, slotIndex: 0 }), { ...base, slotIndex: 0 });
    for (const [slotIndex, serverName] of [[null, null], [-1, 2], ['03', ' ']]) {
      assert.deepEqual(parse({ ...base, slotIndex, serverName }), base);
    }
  }
  assert.deepEqual(parse({ type: 'join_map', mapId: 'home', x: -1, y: 799 }),
    { type: 'join_map', mapId: 'home', x: 0, y: 560, facing: 'right', dirY: 'f', moving: false, nickname: '小精灵师', avatar: plain });
  assert.equal(parse({ type: 'move', ...place, seq: 6, mapId: 'missing' }), null);
  for (const type of ['join_map', 'move', 'leave_map']) assert.equal(parse({ type, mapId: 'unknown' }), null);
});

test('move sequence numbers, map exit and chat channels are checked before broadcast', () => {
  assert.deepEqual(parse({ type: 'move', ...place, seq: 19.99 }), { type: 'move', ...place, seq: 19 });
  assert.deepEqual(parse({ type: 'move', mapId: 'route11', x: 999, y: -5, seq: 0 }),
    { type: 'move', mapId: 'route11', x: 960, y: 0, seq: 0, facing: 'right', dirY: 'f', moving: false });
  for (const seq of [undefined, -0.1, '1', null]) assert.equal(parse({ type: 'move', ...place, seq }), null);
  assert.equal(parseClientWsMessage('{"type":"move","mapId":"home","seq":1e999}'), null);
  assert.deepEqual(parse({ type: 'leave_map', ...place }), { type: 'leave_map', mapId: 'route11' });
  for (const channel of ['map', 'world']) {
    assert.deepEqual(parse({ type: 'chat_send', channel, text: '  星\t河 ' }), { type: 'chat_send', channel, text: '星 河' });
    assert.equal(parse({ type: 'chat_send', channel, text: ' ' }), null);
  }
  assert.equal(parse({ type: 'chat_send', channel: 'other', text: 'local' }), null);
});

import assert from 'node:assert/strict';
import { AppDatabase } from '../../../server/db.ts';
import { LanternError, LanternRooms } from '../../../server/lantern/rooms.ts';
import { lanternWatch } from '../../../shared/lanternGame.ts';

export const IDLE = 600_000;
export const sync = { action: 'sync' };
export const create = (uid, requestId = 'new-game-001') => ({ action: 'create', requestId, uid });
export const join = (uid, code, requestId = 'my-visit-001') => ({ action: 'join', requestId, uid, code });
export const choose = (room, lamp, turn = room.moves.length) => ({ action: 'choose', gameId: room.gameId, lamp, turn });
export const leave = ({ gameId }) => ({ action: 'leave', gameId });
export const vote = ({ gameId }) => ({ action: 'rematch', gameId });

// The HTTP wrapper authenticates before handing the room service an actor.
// Use the real SQLite schema and slot/session lookups without passwords or network.
export function fixture(t, { defaultClock = false } = {}) {
  let time = Date.UTC(2025, 0, 1);
  const now = () => time;
  const db = new AppDatabase(':memory:', now);
  const sql = db.getRawDb();
  if (defaultClock) t.mock.method(Date, 'now', now);
  const rooms = defaultClock ? new LanternRooms(db) : new LanternRooms(db, now);
  t.after(() => {
    rooms.dispose();
    db.close();
  });

  const addUser = sql.prepare(
    "INSERT OR IGNORE INTO users (id,quwan_id,username,display_name,password_hash,created_at) VALUES (?,?,?,'Test','','')",
  );
  const addSession = sql.prepare(
    "INSERT OR IGNORE INTO sessions(token_hash,user_id,created_at,expires_at) VALUES (?,?,'',?)",
  );
  const addSlot = sql.prepare(
    "INSERT OR REPLACE INTO saves(user_id,slot_index,version,player_name,server_name,map_id,starter_id,updated_at,payload_json)" +
    " VALUES (?,?,?,'Test','Local','home','huoxintu','',?)",
  );

  const trainer = (id, options = {}) => {
    const {
      uid = 'pet-' + id, slotIndex = 0, sessionHash = 'local-' + id,
      version = 1, expires = time + 86_400_000, save = {}, pet = {},
    } = options;
    const data = {
      stats: { wildCaught: 1 }, badges: [],
      party: [{ uid, speciesId: 'huoxintu', nickname: 'hidden', crownGrade: 2, ...pet }],
      ...save,
    };
    addUser.run(id, 'user-' + id, 'trainer-' + id);
    addSession.run(sessionHash, id, new Date(expires).toISOString());
    addSlot.run(id, slotIndex, version, JSON.stringify(data));
    const actor = { userId: id, slotIndex, version, sessionHash };
    const send = (cmd = sync) => rooms.handle(actor, cmd);
    const host = (requestId) => send(create(uid, requestId));
    const enter = (room, requestId) => send(join(uid, room.code, requestId));
    const won = (room) => rooms.hasWon(actor, room.gameId);
    const pair = (room) => rooms.winningPair(actor, room.gameId);
    return { actor, uid, send, host, enter, won, pair };
  };

  const duo = () => {
    const a = trainer(1, {
      pet: { speciesId: 'huobaotu', displaySpeciesId: 'huoxintu', crownGrade: 5 },
    });
    const b = trainer(2, {
      slotIndex: 1, pet: { speciesId: 'youyalu' }, save: { stats: { wildCaught: 0 }, badges: ['badge_victory'] },
    });
    const room = b.enter(a.host());
    return { a, b, room };
  };
  return { rooms, sql, db, trainer, duo, now, tick(ms) { time += ms; } };
}

const errors = {
  INVALID_MEMBER: [400, '选一只随身伙伴来守灯吧。'],
  INVALID_CODE: [400, '房号是六位数字。'],
  INVALID_LANTERN_ACTION: [400, '这一步没有认出来，再试一次吧。'],
  LANTERN_CHANGED: [409, '这一局有变化，正在刷新灯阵。'],
  LANTERN_UNAVAILABLE: [404, '没有找到空位，请和朋友核对房号。'],
  LANTERN_LOCKED: [403, '先去野外收服一只伙伴，再来一起守灯吧。'],
  LANTERN_OTHER_ROLE: [409, '先让另一位训练师离开守灯房间。'],
  ALREADY_SEATED: [409, '你已在守灯房间里了。'],
  LANTERN_BUSY: [503, '街灯都有人守了，稍后再来吧。'],
};
export function rejects(run, code, message = errors[code][1]) {
  assert.throws(run, (error) => {
    assert.ok(error instanceof LanternError);
    assert.equal(error.code, code);
    assert.equal(error.status, errors[code][0]);
    assert.equal(error.message, message);
    return true;
  });
}

export function finish({ a, b, room }, result = 'won') {
  let board = room;
  for (let turn = 0; turn < (result === 'won' ? 3 : 5); turn++) {
    const wind = lanternWatch(board.seed, board.moves).wind;
    a.send(choose(board, result === 'won' ? wind : 0));
    board = b.send(choose(board, result === 'won' ? (wind + 1) % 3 : 0));
    assert.equal(board.moves.length, turn + 1);
  }
  assert.equal(board.phase, result);
  return board;
}

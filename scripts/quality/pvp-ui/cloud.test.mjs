import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StrictMode } from 'react';
import { act, all, click, h, input, mount, one } from '../dom.mjs';
import { button, choose, text, tick } from '../menus/kit.mjs';
import { PvpArenaModal } from '../../../src/features/pvp/PvpArenaModal.tsx';
import { PvpClientController } from '../../../src/features/pvp/pvpClient.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { createDefaultFairTeam, loadSavedFairTeam, saveFairTeam } from '../../../src/features/pvp/pvpClient.ts';
import { fair, ranked, rig } from './bench.mjs';
import { records } from './local.mjs';

const target = { quwanId: '76000002', nickname: '小雨' };
const challenge = { initialTab: 'friend', autoCreateFriendTarget: target };
const accept = { initialTab: 'friend', autoJoinRoomCode: ' qa-1234 ' };
const cloud = createDefaultFairTeam().slice(1);

function delayed(t, options) {
  const ui = rig(t, options);
  const { store, respond } = records(t, ui);
  store.saveFairTeam(1, cloud);
  const read = Promise.withResolvers();
  ui.routes.set(fair, async request => {
    const response = await respond(request);
    if (request.method === 'GET') await read.promise;
    return response;
  });
  const release = async () => { read.resolve(); await tick(); };
  return { ui, store, release };
}

test('a friend challenge waits for the saved two-pet lineup and leaves its cloud record untouched', async t => {
  const { ui, store, release } = delayed(t);
  const original = store.getFairTeam(1);
  ui.show(challenge);
  await tick();
  assert.equal(ui.uploads().length, 0);
  assert.deepEqual(store.getFairTeam(1), original);
  assert.equal(ui.sent.length, 0);
  ui.advance(2999);
  await tick();
  assert.equal(ui.sent.length, 0);
  await release();
  assert.deepEqual(ui.toasts, []);
  assert.deepEqual(ui.sent, [{ type: 'pvp_room_create', mode: ranked, fairBuilds: cloud, nickname: '小星', slotIndex: 0 }]);
  assert.equal(all('.gate-stage .fb-pet').length || cloud.length, 2);
  assert.deepEqual(loadSavedFairTeam(), cloud);
  assert.deepEqual(store.getFairTeam(1), original);
  assert.equal(ui.uploads().length, 0);
});

test('manual matchmaking uses the arriving team without re-saving it or sending a second request on double click', async t => {
  const { ui, release } = delayed(t);
  let writes = 0;
  ui.show({ onFlushSaveBeforePvp: async () => { writes++; } });
  choose('开始对战');
  assert.equal(button('同步中…').disabled, true);
  choose('同步中…');
  assert.equal(ui.sent.length, 0);
  await release();
  assert.deepEqual(ui.sent, [{ type: 'pvp_queue_join', mode: ranked, fairBuilds: cloud, nickname: '小星', slotIndex: 0 }]);
  assert.equal(ui.uploads().length, 0);
  assert.equal(button('同步中…').disabled, true);
  assert.equal(writes, 0);
});

test('accepting a friend invitation waits for the preset and backpack, then joins once with both lineups', async t => {
  const { ui, release } = delayed(t);
  const flushed = Promise.withResolvers();
  let calls = 0;
  ui.show({ ...accept, onFlushSaveBeforePvp: () => { ++calls; return flushed.promise; } });
  await tick();
  assert.equal(ui.sent.length, 0);
  assert.equal(ui.uploads().length, 0);
  await release();
  assert.equal(ui.sent.length, 0);
  assert.equal(calls, 1);
  flushed.resolve();
  await tick();
  assert.equal(ui.sent.length, 1);
  const [join] = ui.sent;
  assert.equal(join.type, 'pvp_room_join');
  assert.equal(join.roomCode, 'QA1234');
  assert.deepEqual(join.fairBuilds, cloud);
  assert.deepEqual(join.party, ui.save.party);
  assert.equal(ui.uploads().length, 0);
});

test('a stuck initial read cannot lock matchmaking or overwrite a different saved team', async t => {
  const { ui, store, release } = delayed(t);
  const local = createDefaultFairTeam().slice(0, 1);
  saveFairTeam(local);
  ui.show();
  choose('开始对战');
  ui.advance(3000);
  await tick();
  assert.deepEqual(ui.sent[0].fairBuilds, local);
  assert.deepEqual(ui.toasts, ['本次公平对战将使用本机阵容。']);
  assert.equal(button('同步中…').disabled, true);
  await release();
  assert.equal(ui.sent.length, 1);
  assert.equal(ui.uploads().length, 0);
  assert.deepEqual(store.getFairTeam(1).builds, cloud);
});

test('a failed initial read keeps the local team playable and never replaces the server preset', async t => {
  const ui = rig(t);
  const { store, respond } = records(t, ui);
  store.saveFairTeam(1, cloud);
  ui.routes.set(fair, request => request.method === 'GET' ? Promise.reject(Error('offline')) : respond(request));
  ui.show(challenge);
  await tick();
  assert.equal(ui.sent.length, 1);
  assert.deepEqual(ui.sent[0].fairBuilds, createDefaultFairTeam());
  assert.deepEqual(ui.toasts, ['本次公平对战将使用本机阵容。']);
  assert.deepEqual(store.getFairTeam(1).builds, cloud);
  assert.equal(ui.uploads().length, 0);
});

test('editing before the cloud reply releases matchmaking, preserves the edit and saves it just once', async t => {
  const { ui, store, release } = delayed(t);
  ui.show({ initialTab: 'builder' });
  click(one('[data-slot="2"] .fb-actor'));
  choose('性格与外观');
  choose('移出 炎晶兔');
  const local = loadSavedFairTeam();
  choose('去开战');
  await tick();
  assert.equal(ui.sent.length, 1);
  assert.deepEqual(ui.sent[0].fairBuilds, local);
  assert.deepEqual(ui.toasts, []);
  await release();
  ui.advance(450);
  await tick();
  assert.deepEqual(loadSavedFairTeam(), local);
  assert.deepEqual(store.getFairTeam(1).builds, local);
  assert.equal(ui.uploads().length, 1);
});

test('explicit save during the initial read is respected, even when saving the suggested lineup', async t => {
  const { ui, store, release } = delayed(t);
  ui.show({ initialTab: 'builder' });
  choose('保存队伍');
  await tick();
  assert.equal(ui.uploads().length, 1);
  assert.deepEqual(store.getFairTeam(1).builds, createDefaultFairTeam());
  choose('去开战');
  await tick();
  assert.deepEqual(ui.sent.map(message => message.type), ['pvp_queue_join']);
  assert.deepEqual(ui.sent[0].fairBuilds, createDefaultFairTeam());
  await release();
  assert.deepEqual(loadSavedFairTeam(), createDefaultFairTeam());
  assert.equal(ui.sent.length, 1);
});

test('leaving the screen before the first read finishes cancels the pending room and late UI updates', async t => {
  const { ui, release } = delayed(t);
  ui.show(challenge);
  choose('返回，关闭趣丸竞技场');
  assert.deepEqual(ui.events, [['close']]);
  // The owner can defer unmount until its exit transition finishes.
  await release();
  ui.close();
  ui.advance(5000);
  await tick();
  assert.equal(ui.sent.length, 0);
  assert.equal(ui.uploads().length, 0);
  assert.equal(localStorage.getItem('snjlw_pvp_fair_team_v1'), null);
});

test('changing page accounts while a room is loading cancels the old request and the deferred backpack flush', async t => {
  const { ui, release } = delayed(t);
  let flushed = 0;
  ui.show({ ...accept, onFlushSaveBeforePvp: async () => { flushed++; } });
  bindPageAccount(2);
  await release();
  ui.advance(5000);
  await tick();
  assert.equal(flushed, 0);
  assert.equal(ui.sent.length, 0);
  assert.equal(ui.uploads().length, 0);
  assert.equal(localStorage.getItem('snjlw_pvp_fair_team_v1'), null);
});

test('an account change or disconnect during a backpack flush prevents a late room join', async t => {
  const ui = rig(t);
  for (const reason of ['account', 'disconnected', 'unmounted']) {
    bindPageAccount(1);
    ui.status('connected');
    const hold = Promise.withResolvers();
    let calls = 0;
    const update = ui.show({ ...accept, onFlushSaveBeforePvp: () => { calls++; return hold.promise; } });
    await tick();
    assert.equal(calls, 1);
    if (reason === 'account') {
      bindPageAccount(2);
      update({ currentUserId: 2 });
    } else if (reason === 'disconnected') ui.status('disconnected');
    else ui.close();
    await act(async () => { hold.resolve(); });
    await tick();
    assert.equal(ui.sent.length, 0);
    assert.equal(ui.uploads().length, 0);
    ui.close();
  }
});

test('the late reply after timeout cannot undo a new edit, even when the trainer has already closed the window', async t => {
  const { ui, store, release } = delayed(t);
  ui.show();
  ui.advance(3000);
  await tick();
  choose('配队');
  click(one('[data-slot="2"] .fb-actor'));
  choose('性格与外观');
  choose('移出 炎晶兔');
  const edited = loadSavedFairTeam();
  choose('关闭公平配队');
  ui.close();
  await tick();
  assert.deepEqual(store.getFairTeam(1).builds, edited);
  assert.equal(ui.uploads().length, 1);
  await release();
  ui.advance(5000);
  await tick();
  assert.deepEqual(loadSavedFairTeam(), edited);
  assert.deepEqual(store.getFairTeam(1).builds, edited);
  assert.equal(ui.uploads().length, 1);
  assert.equal(ui.sent.length, 0);
});

test('an old edit must not be uploaded on a different page account after switching or leaving', async t => {
  const { ui, store, release } = delayed(t);
  ui.show({ initialTab: 'builder' });
  click(one('[data-slot="1"] .fb-actor'));
  choose('性格与外观');
  choose('切换雄雌');
  bindPageAccount(2);
  ui.advance(450);
  await release();
  assert.equal(ui.uploads().length, 0);
  assert.deepEqual(store.getFairTeam(1).builds, cloud);
  assert.deepEqual(store.getFairTeam(2).builds, []);
  ui.close();
  ui.advance(1000);
  assert.equal(ui.uploads().length, 0);
});

test('opening the builder while a queue request waits cannot submit a second match', async t => {
  const { ui, release } = delayed(t);
  ui.show();
  choose('开始对战');
  assert.equal(button('配队').disabled, true);
  await release();
  assert.equal(ui.sent.length, 1);
  assert.deepEqual(ui.sent[0].fairBuilds, cloud);
  assert.equal(ui.uploads().length, 0);
});

test('a late successful read cannot replace an edited lineup after the time limit', async t => {
  const { ui, store, release } = delayed(t);
  ui.show({ initialTab: 'builder' });
  ui.advance(3000);
  await tick();
  click(one('[data-slot="2"] .fb-actor'));
  choose('性格与外观');
  choose('移出 炎晶兔');
  const edited = loadSavedFairTeam();
  await release();
  assert.deepEqual(loadSavedFairTeam(), edited);
  ui.advance(450);
  await tick();
  assert.deepEqual(store.getFairTeam(1).builds, edited);
});

test('leaving by unmount during debounce cancels pending cloud work but preserves the local edit', async t => {
  const { ui, store, release } = delayed(t);
  ui.show({ initialTab: 'builder' });
  click(one('[data-slot="1"] .fb-actor'));
  choose('性格与外观');
  choose('移出 草晶兽');
  click(one('[data-slot="1"] .fb-actor'));
  choose('性格与外观');
  choose('移出 炎晶兔');
  ui.close();
  await release();
  ui.advance(5000);
  await tick();
  assert.deepEqual(store.getFairTeam(1).builds, cloud);
  assert.equal(loadSavedFairTeam().length, 1);
  assert.equal(ui.uploads().length, 0);
});

test('development remounts still create a single automatic challenge or join with the cloud team', async t => {
  const ui = rig(t);
  const { store } = records(t, ui);
  store.saveFairTeam(1, cloud);
  for (const invitation of [challenge, accept]) {
    const client = new PvpClientController({ sender: { send: msg => { ui.sent.push(msg); return true; } } });
    client.setConnectionStatus('connected');
    mount(StrictMode, { children: h(PvpArenaModal, {
      save: ui.save, controller: client, currentUserId: 1, onClose: ui.action('close'), ...invitation,
    }) });
    await tick();
    ui.close();
  }
  assert.deepEqual(ui.sent.map(msg => msg.type), ['pvp_room_create', 'pvp_room_join']);
  assert.ok(ui.sent.every(msg => msg.fairBuilds.length === 2));
  assert.equal(ui.uploads().length, 0);
});

test('a switched account hydrates its own team, cancels a pending upload and releases a waiting UI', async t => {
  const ui = rig(t);
  const initial = Promise.withResolvers();
  const second = createDefaultFairTeam().slice(0, 1);
  ui.routes.set(fair, request => request.headers['X-Page-Account'] === '1'
    ? initial.promise : Response.json({ ok: true, builds: second }));
  const change = ui.show({ initialTab: 'builder' });
  click(one('[data-slot="1"] .fb-actor'));
  choose('性格与外观');
  choose('切换雄雌');
  bindPageAccount(2);
  change({ currentUserId: 2 });
  await tick();
  assert.deepEqual(loadSavedFairTeam(), second);
  initial.resolve(Response.json({ ok: true, builds: cloud }));
  ui.advance(600);
  await tick();
  assert.equal(ui.uploads().length, 0);
  click(one('.fb-overlay'));
  choose('去开战');
  await tick();
  assert.deepEqual(ui.sent[0].fairBuilds, second);
  assert.equal(ui.uploads().length, 0);
});

test('the first account finishing its backpack flush cannot unlock the second account pending request', async t => {
  const ui = rig(t);
  const second = Promise.withResolvers();
  const first = Promise.withResolvers();
  ui.routes.set(fair, request => request.headers['X-Page-Account'] === '2'
    ? second.promise : Response.json({ ok: true, builds: cloud }));
  const change = ui.show({ ...accept, onFlushSaveBeforePvp: () => first.promise });
  await tick();
  bindPageAccount(2);
  change({ currentUserId: 2, autoJoinRoomCode: undefined });
  assert.equal(button('开始对战').disabled, false);
  choose('开始对战');
  first.resolve();
  await tick();
  assert.equal(button('同步中…').disabled, true);
  assert.equal(ui.sent.length, 0);
  second.resolve(Response.json({ ok: true, builds: cloud }));
  await tick();
  assert.deepEqual(ui.sent.map(msg => msg.type), ['pvp_queue_join']);
});

test('changing the active connection routes a new room request only through the connected controller', async t => {
  const ui = rig(t);
  const errors = [];
  const record = event => errors.push(event.message);
  window.addEventListener('error', record);
  t.after(() => window.removeEventListener('error', record));
  const swap = ui.show({ onToast: undefined });
  await tick();
  ui.status('disconnected');
  const sent = [];
  const replacement = new PvpClientController({ sender: { send: msg => { sent.push(msg); return true; } } });
  replacement.setConnectionStatus('connected');
  swap({ controller: replacement });
  choose('好友房');
  choose('创建房间');
  await tick();
  assert.equal(ui.sent.length, 0);
  assert.deepEqual(sent.map(item => item.type), ['pvp_room_create']);
  act(() => { replacement.setConnectionStatus('disconnected'); });
  choose('关闭好友房');
  choose('配队');
  choose('去开战');
  assert.equal(ui.uploads().length, 0);
  assert.equal(sent.length, 1);
  assert.deepEqual(errors, []);
});

test('the initial read deadline is retired promptly on completion and when the owner closes the arena', async t => {
  const ui = rig(t);
  const expired = () => {
    const deadlines = window.setTimeout.mock.calls.filter(call => call.arguments[1] === 3000);
    return deadlines.filter(handle => window.clearTimeout.mock.calls.some(c => c.arguments[0] === handle.result)).length;
  };
  ui.show();
  await tick();
  assert.equal(expired(), 1);
  ui.close();
  const stuck = Promise.withResolvers();
  ui.routes.set(fair, () => stuck.promise);
  ui.show(challenge);
  ui.close();
  await tick();
  assert.equal(expired(), 2);
  assert.equal(ui.sent.length, 0);
  stuck.resolve(Response.json({ builds: cloud }));
  await tick();
  assert.equal(ui.sent.length, 0);
});

test('a new account and replacement socket must not act on the previous trainer’s pending invitation', async t => {
  const { ui, release } = delayed(t);
  const replacement = [];
  const newClient = new PvpClientController({ sender: { send: msg => { replacement.push(msg); return true; } } });
  newClient.setConnectionStatus('connected');
  const update = ui.show(challenge);
  bindPageAccount(2);
  update({ currentUserId: 2, controller: newClient });
  await release();
  assert.equal(ui.sent.length, 0);
  assert.equal(replacement.length, 0);
  choose('好友房');
  choose('创建房间');
  await tick();
  assert.equal(replacement.length, 1);
  act(() => { newClient.handleServerMessage({ type: 'pvp_room_created', mode: ranked, roomCode: '123ABC',
    roomId: 'second', expiresAt: Date.now() + 10000 }); });
  await tick();
  assert.equal(ui.requests.some(req => req.url === '/api/friends/duel-invite'), false);
  assert.equal(button('离开房间').disabled, false);
});

test('a previous account’s room code is cleared and cannot be replayed on the next connection', async t => {
  const { ui, release } = delayed(t);
  const sent = [];
  const replacement = new PvpClientController({ sender: { send: msg => { sent.push(msg); return true; } } });
  replacement.setConnectionStatus('connected');
  const update = ui.show(accept);
  bindPageAccount(2);
  update({ currentUserId: 2, controller: replacement });
  await release();
  assert.equal(one('[aria-label="好友房间号"]').value, '');
  assert.equal(ui.sent.length, 0);
  assert.equal(sent.length, 0);
});

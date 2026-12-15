import assert from 'node:assert/strict';
import { act, mount, unmount } from '../dom.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { island } from '../server/island.mjs';

export const text = () => document.body.textContent.replace(/\s+/g, ' ').trim();
export function callbacks(t) {
  const events = [];
  const capture = name => (...args) => {
    events.push([name, ...args.filter(arg => typeof arg === 'string' || typeof arg === 'number')]);
  };
  const props = {
    isAuthenticated: true, onClose: capture('close'), onToast: capture('toast'), onOpenTrainerCard: capture('profile'),
    onChallengeDuel: capture('duel'), onVisitHome: capture('visit'), onFriendsChanged: capture('friends'),
    onPendingCountChange: capture('pending'), onOpenCostume: capture('costume'),
  };
  t.mock.method(audio, 'playSfx', capture('sound'));
  return { events, props, calls: name => events.filter(e => e[0] === name).map(e => e.slice(1)) };
}

// Use the real API client and a local SQLite game server. A test session can
// reach only the loopback origin created for this test and only its API paths.
export async function club(t, count = 2) {
  const ui = callbacks(t);
  const site = await island(t);
  const profiles = [], ids = [], sessions = [];
  for (let n = 0; n < count; n++) {
    const id = n + 1;
    const user = site.user(id);
    const { save } = await user.create(0, { playerName: ['云雀', '星河', '海盐', '冬青', '白茶'][n],
      gender: n % 2 ? 'M' : 'F', starterId: 'huoxintu' });
    ids.push(save.quwanId);
    profiles.push(save);
    sessions.push(site.db.createSession(id));
  }
  let active = 0;
  const requests = [];
  const pending = new Set();
  const raw = globalThis.fetch;
  const send = async (path, init = {}) => {
    if (typeof path !== 'string' || !path.startsWith('/api/') || new URL(path, site.url).origin !== site.url) {
      throw Error('Unexpected destination for a local social test');
    }
    requests.push([path, init.method]);
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer ' + sessions[active].token);
    headers.set('X-Page-Account', String(active + 1));
    const response = await raw(site.url + path, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(3000) });
    const data = await response.text();
    return new Response(data, { status: response.status, headers: response.headers });
  };
  t.mock.method(globalThis, 'fetch', (path, init) => {
    const req = send(path, init);
    pending.add(req);
    const finish = () => pending.delete(req);
    req.then(finish, finish);
    return req;
  });
  const flush = async () => {
    for (let i = 0; i < 8; i++) {
      await act(async () => { await Promise.all([...pending]); await new Promise(done => setImmediate(done)); });
      if (!pending.size) return;
    }
    assert.fail('Social view did not settle');
  };
  t.after(() => unmount());
  const draw = async (type, overrides = {}) => {
    const update = mount(type, { ...ui.props, ...overrides });
    await flush();
    return update;
  };
  return { ...ui, ids, profiles, requests, flush, draw, as: n => { active = n; }, send };
}

#!/usr/bin/env node
// Run after npm run build. Exercise the browser API against an isolated HTTP server.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAppServer } from '../dist-server/server/app.js';
import * as api from '../src/engine/api.ts';
import { clearSlotEffects, selectSlotForEffects, withSlotVersion } from '../src/engine/slotEffects.ts';

const dir = mkdtempSync(join(tmpdir(), 'snjlw-effects-'));
const dbPath = join(dir, 'test.sqlite');
let now = Date.now();
const app = createAppServer({ dbPath, distDir: dir, assetArchiveDir: null, now: () => now });
const http = globalThis.fetch;
const db = new DatabaseSync(dbPath);
const draft = { playerName: '小溪', gender: 'F', starterId: 'youyalu' };

try {
  const { url } = await app.listen(0, '127.0.0.1');
  async function register() {
    const auth = await http(url + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'test' + randomBytes(5).toString('hex'),
        password: randomBytes(12).toString('hex'),
      }),
    });
    assert.equal(auth.status, 201);
    const cookie = auth.headers.get('set-cookie').split(';')[0];
    const { user } = await auth.json();
    const send = (path, init = {}) => http(url + path, {
      ...init,
      headers: { Cookie: cookie, 'X-Page-Account': String(user.id), ...init.headers },
    });
    const post = async (path, body, status, headers = {}) => {
      const response = await send('/api/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, status, path);
      const result = await response.json();
      if (status === 412) assert.equal(result.error, 'SLOT_RETIRED');
      return result;
    };
    return { send, post, user };
  }

  const { send, post, user } = await register();
  const host = await register();
  await host.post('save/0/create', draft, 201);
  const visit = `visit/${host.user.quwanId}/bless`;
  // Resolve browser-relative URLs and supply the temporary user's session.
  globalThis.fetch = send;
  const first = await api.createServerSaveSlot(0, draft);
  const second = await post('save/1/create', draft, 201);
  const plot = { slotIndex: 0, kind: 'farm_plot', refKey: 'plot_0' };
  const batch = { slotIndex: 0, items: [plot] };
  const mail = (await api.fetchPlayerMails()).mails[0];
  const mailPath = `mails/${mail.id}/claim`;
  const retired = (err) => api.isApiError(err) && err.status === 412 && err.code === 'SLOT_RETIRED';
  const view = async (index) => (await send('/api/save/' + index)).json();
  await api.startServerTimer(plot);
  await api.deleteSaveSlot(0, (await api.fetchSaves()).slots[0]);

  // While the slot is empty, never consume or redirect an old reward.
  await assert.rejects(api.claimServerMail(mail.id, 0), retired);
  await assert.rejects(api.blessFriendHomeApi(host.user.quwanId, 'like_home', 0), retired);
  await assert.rejects(api.startServerTimer(plot), retired);
  assert.deepEqual((await view(1)).save, second.save);
  await post(mailPath, {}, 412);
  await post(visit, { action: 'like_home' }, 412);

  // Another tab has created a role. Reading the roster must not rebind this page.
  now += 1000;
  const replacement = await post('save/0/create', draft, 201);
  const current = { 'X-Slot-Version': String(replacement.version) };
  assert.ok(replacement.version > first.version);
  await api.fetchSaves();
  await post('timers/start', plot, 200, current);
  // Visiting the new home reads the current owner's timers, not the visitor's.
  const visitNewHome = await host.send('/api/visit/' + user.quwanId);
  assert.equal(visitNewHome.status, 200);
  await visitNewHome.body.cancel();
  db.prepare('INSERT OR REPLACE INTO user_quota_wallets(user_id, voucher_balance, updated_at) VALUES (?, 1, ?)')
    .run(user.id, new Date(now).toISOString());
  await assert.rejects(api.claimServerMail(mail.id, 0), retired);
  await assert.rejects(api.blessFriendHomeApi(host.user.quwanId, 'like_home', 0), retired);
  await assert.rejects(api.fetchServerTimers(0), retired);
  await assert.rejects(api.startServerTimer(plot), retired);
  await assert.rejects(api.batchStartServerTimers(batch), retired);
  await assert.rejects(api.cancelServerTimer(plot), retired);
  await assert.rejects(api.speedupServerTimer(plot), retired);
  for (const version of [undefined, '0', 'NaN', String(replacement.version + 1)]) {
    await post('timers/start', plot, 412, version ? { 'X-Slot-Version': version } : {});
  }
  assert.equal((await api.fetchPlayerMails()).mails[0].claimedAt, null);
  assert.deepEqual((await view(0)).save, replacement.save);
  const fast = await post('timers/speedup', plot, 200, current);
  assert.equal(fast.voucherBalance, 0);
  await assert.rejects(api.claimServerTimer(plot), retired);
  await assert.rejects(api.batchClaimServerTimers(batch), retired);

  // Returning to this slot must immediately work. Ordinary saves raise its
  // version but do not invalidate the selection or re-credit duplicate claims.
  await api.fetchSaveSlot(0);
  assert.equal((await api.fetchServerTimers(0)).timers.length, 1);
  await api.claimServerTimer(plot);
  assert.equal((await api.claimServerMail(mail.id, 0)).newlyClaimed, true);
  assert.equal((await api.claimServerMail(mail.id, 0)).newlyClaimed, false);
  const bless = () => api.blessFriendHomeApi(host.user.quwanId, 'like_home', 0);
  assert.equal((await bless()).newlyBlessed, true);
  assert.equal((await bless()).newlyBlessed, false);
  await api.batchStartServerTimers(batch);
  now += 180_000;
  assert.equal((await api.batchClaimServerTimers(batch)).timers.length, 1);

  // A late roster entry or reward response must not affect the new page.
  const delayed = Promise.withResolvers();
  const oldEntry = selectSlotForEffects(0, delayed.promise);
  await api.fetchSaveSlot(1);
  delayed.resolve(replacement);
  await assert.rejects(oldEntry);
  assert.equal((await api.fetchServerTimers(1)).timers.length, 0);
  const pending = Promise.withResolvers();
  const oldReply = withSlotVersion(1, () => pending.promise);
  clearSlotEffects();
  pending.resolve({ ok: true });
  await assert.rejects(oldReply);
  await assert.rejects(api.fetchServerTimers(1));
  console.log('PASS  retired-slot side effects: mail, visits, timers, retry, and late replies');
} finally {
  globalThis.fetch = http;
  db.close();
  await app.close();
  rmSync(dir, { recursive: true, maxRetries: 3 });
}

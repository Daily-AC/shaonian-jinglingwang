#!/usr/bin/env node
// npm run build first. Only synthetic accounts in an isolated SQLite database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createAppServer } from '../dist-server/server/app.js';
import * as api from '../src/engine/api.ts';
import { SaveSyncManager } from '../src/engine/saveSync.ts';
import { creditReceipt, mergeSlotCredit } from '../src/engine/slotCredit.ts';

const http = globalThis.fetch;
const app = createAppServer({ dbPath: ':memory:', assetArchiveDir: null });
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
    return { user, send };
  }

  const host = await register();
  globalThis.fetch = host.send;
  await api.createServerSaveSlot(0, draft);
  const { send } = await register();
  globalThis.fetch = send;
  const original = await api.createServerSaveSlot(0, draft);
  const start = { ...original.save, stamps: 123 };
  const put = await api.putSaveSlot(0, { save: start, expectedVersion: original.version });
  const sync = new SaveSyncManager();
  sync.setEnabled(true);
  sync.setSlotVersion(0, put.version);
  sync.markLoadedClean(start);

  const local = { ...start, pearls: start.pearls + 711 };
  sync.scheduleSave(local);
  assert.equal(await sync.flushIfDirty(local), true);
  const mail = (await api.fetchPlayerMails()).mails[0];
  const claim = await api.claimServerMail(mail.id, 0);
  const visit = await api.blessFriendHomeApi(host.user.quwanId, 'like_home', 0);
  assert.equal(claim.newlyClaimed, true);
  assert.equal(visit.newlyBlessed, true);
  const bonus = { pearls: visit.rewardPearls, stamps: 0 };
  const spent = { ...local, pearls: local.pearls - 120, stamps: local.stamps - 100 };
  sync.scheduleSave(spent);

  // An out-of-order receipt cannot skip an unconfirmed version, nor can
  // replaying the same receipt overwrite newer balances or double credit.
  assert.equal(mergeSlotCredit(sync, spent, visit.updatedSlot, bonus), null);
  const first = mergeSlotCredit(sync, spent, claim.updatedSlot, claim.granted);
  assert.ok(first);
  assert.equal(mergeSlotCredit(sync, first, claim.updatedSlot, claim.granted), null);
  const second = mergeSlotCredit(sync, first, visit.updatedSlot, bonus);
  assert.ok(second);
  assert.equal(mergeSlotCredit(sync, second, claim.updatedSlot, claim.granted), null);
  assert.equal((await api.claimServerMail(mail.id, 0)).newlyClaimed, false);
  assert.equal((await api.blessFriendHomeApi(host.user.quwanId, 'like_home', 0)).newlyBlessed, false);

  // Simulate leaving as soon as crediting completes, before the debounce timer.
  assert.equal(await sync.flushIfDirty(second), true);
  sync.reset();
  const { save, version } = await api.fetchSaveSlot(0);
  assert.equal(save.pearls, start.pearls + 711 - 120 + mail.rewardPearls + visit.rewardPearls);
  assert.equal(save.stamps, start.stamps - 100 + mail.rewardStamps);
  // A background save fired while the bank reply is delayed must carry
  // both the local debit and the new credit, using the acknowledged version.
  sync.setEnabled(true);
  sync.setSlotVersion(0, version);
  sync.markLoadedClean(save);
  const reward = await api.deliverMilestoneMail('weather_wins_3');
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  const debit = { ...save, pearls: save.pearls - 120 };
  let merged;
  const credit = sync.runSlotCredit(async () => {
    const receipt = await api.claimServerMail(reward.mail.id, 0);
    ready.resolve();
    await release.promise;
    return receipt;
  }, (reply) => {
    merged = mergeSlotCredit(sync, debit, reply.updatedSlot, reply.granted);
  });
  await ready.promise;
  sync.scheduleSave(debit);
  sync.flushOnUnload(debit);
  const queued = sync.flushIfDirty(debit);
  release.resolve();
  await credit;
  assert.ok(merged);
  assert.equal(await queued, true);
  const final = await api.fetchSaveSlot(0);
  assert.equal(final.save.pearls, save.pearls - 120 + reward.mail.rewardPearls);
  assert.equal(sync.hasConflict(), false);

  // A failed request unlocks the next save. A reset must discard late replies.
  await assert.rejects(sync.runSlotCredit(() => Promise.reject(new Error('offline')), assert.fail));
  const pending = { ...final.save, stamps: final.save.stamps - 1 };
  sync.scheduleSave(pending);
  assert.equal(await sync.flushIfDirty(pending), true);
  assert.equal((await api.fetchSaveSlot(0)).save.stamps, pending.stamps);
  // If the successful response was lost, retry is read-only. It can recover
  // an isolated credit but cannot silently merge a different save.
  const unreplied = await api.deliverMilestoneMail('weather_wins_6');
  await api.claimServerMail(unreplied.mail.id, 0);
  const repeated = await api.claimServerMail(unreplied.mail.id, 0);
  assert.equal(repeated.newlyClaimed, false);
  const recovered = await creditReceipt(repeated, pending);
  assert.ok(recovered.award);
  const once = mergeSlotCredit(sync, pending, recovered.receipt, recovered.award);
  assert.equal(once.pearls, pending.pearls + unreplied.mail.rewardPearls);
  assert.equal(mergeSlotCredit(sync, once, recovered.receipt, recovered.award), null);
  const unrelated = await creditReceipt(repeated, { ...pending, playerName: '另一位训练师' });
  assert.equal(unrelated.award, null);

  const delayed = Promise.withResolvers();
  let accepted = false;
  const stale = sync.runSlotCredit(() => delayed.promise, () => { accepted = true; });
  await Promise.resolve();
  const lateEdit = { ...once, pearls: once.pearls + 4 };
  sync.scheduleSave(lateEdit);
  const lateFlush = sync.flushIfDirty(lateEdit);
  // An unresolved checkpoint should fail the test rather than hang this local server.
  const watchdog = setTimeout(() => { throw new Error('Save confirmation stalled'); }, 15000);
  watchdog.unref();
  const lateConfirmation = sync.confirmCheckpoint(lateEdit, save => save.pearls === lateEdit.pearls);
  sync.reset();
  const replacement = await api.createServerSaveSlot(1, draft);
  sync.setEnabled(true);
  sync.setSlotVersion(1, replacement.version);
  sync.markLoadedClean(replacement.save);
  delayed.resolve(visit);
  await assert.rejects(stale);
  assert.equal(accepted, false);
  assert.equal(await lateFlush, false, 'a queued save must not outlive its session');
  assert.equal(await lateConfirmation, false, 'a new role cannot confirm an old reward');
  assert.equal((await api.fetchSaveSlot(0)).save.pearls, once.pearls);
  assert.deepEqual((await api.fetchSaveSlot(1)).save, replacement.save);
  let sent = false;
  const canceled = sync.runSlotCredit(async () => { sent = true; }, assert.fail);
  sync.reset();
  await assert.rejects(canceled);
  assert.equal(sent, false);
  console.log('PASS  slot credits: pending rewards and spending, idempotent retry, ordering, and re-entry');

  // Use an actual test slot. Drop the first request, then either retry it or
  // substitute an authoritative snapshot that lacks the pending reward.
  const rewardSave = { ...replacement.save, stamps: replacement.save.stamps + 2 };
  const credited = save => save.stamps === rewardSave.stamps;
  for (const substitute of [true, false]) {
    sync.reset();
    sync.setEnabled(true);
    sync.setSlotVersion(1, replacement.version);
    sync.markLoadedClean(replacement.save);
    const offline = Promise.withResolvers();
    const unsubscribe = sync.subscribe(snap => { if (snap.status === 'offline') offline.resolve(); });
    globalThis.fetch = async () => { throw new Error('test connection lost'); };
    const confirmed = sync.confirmCheckpoint({ ...rewardSave }, credited);
    await offline.promise;
    unsubscribe();
    globalThis.fetch = send;
    if (substitute) {
      const remote = await api.fetchSaveSlot(1);
      assert.ok(sync.adoptServerVersion(1, remote.version, remote.save));
    } else {
      sync.retryNow();
    }
    assert.equal(await confirmed, !substitute);
    assert.equal(credited((await api.fetchSaveSlot(1)).save), !substitute);
  }
  const invalid = { ...rewardSave, pearls: -1 };
  assert.equal(await sync.confirmCheckpoint(invalid, save => save.pearls === -1), false);
  assert.equal((await api.fetchSaveSlot(1)).save.pearls, rewardSave.pearls);
  sync.reset();
  clearTimeout(watchdog);
  console.log('PASS  checkpoint: retry, superseded reward, rejected save and role change');
} finally {
  globalThis.fetch = http;
  await app.close();
}

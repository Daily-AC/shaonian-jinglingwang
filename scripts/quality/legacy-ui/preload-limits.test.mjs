import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { CONFIG, flush } from '../media/browser.mjs';
import { BYTES, READY, entry, moon, site, tune } from '../media/site.mjs';

test('an old extensionless media entry warms as binary without guessing a content type', async t => {
  const name = '/assets/maps/legacy';
  const b = await site(t, {items:[entry(name)]});
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.deepEqual(b.mediaUrls(), [name]);
  assert.equal(b.puts[0].res.headers.get('content-type'), 'application/octet-stream');
  assert.equal(b.puts[0].res.headers.get('content-length'), '4');
  assert.equal(JSON.parse(b.local.getItem(BYTES))[name],4);
});

test('a versioned image is announced with its canonical label before a player cancels', async t => {
  const b = await site(t,{env:CONFIG,items:[entry(moon)]});
  const control = new AbortController();
  const progress = [];
  const download = b.app.preloadAssets({
    pack:'map', extraPaths:[' /assets/maps/moon.jpg?pack=old#sprite ', moon],
    signal:control.signal, onProgress:state=>{
      progress.push([state.active, state.currentFile]);
      if (state.currentFile) control.abort();
    },
  });
  await flush();
  assert.equal(control.signal.aborted,true);
  assert.deepEqual(b.mediaUrls(),[]);
  assert.deepEqual(b.delays(),[]);
  assert.equal(getEventListeners(control.signal,'abort').length,0);
  const result=await download;
  assert.deepEqual(progress,[[true,''],[true,'maps/moon.jpg'],[false,'']]);
  assert.equal(result.doneFiles,0);
  assert.deepEqual(result.failedPaths,[]);
  assert.equal(b.local.getItem(BYTES),null);
  assert.equal(b.local.getItem(READY),null);
});

test('the final idle yield can be cancelled without requesting later paths or discarding user settings', async t => {
  const b=await site(t,{items:[entry(moon),entry(tune)]});
  b.local.setItem('quality','balanced');
  const cancel=b.app.startIdleMultiplayerWarmup({concurrency:1});
  await flush();
  b.advance(119);
  assert.deepEqual(b.mediaUrls(),[moon]);
  cancel();
  b.advance(1);
  await flush();
  assert.deepEqual(b.mediaUrls(),[moon]);
  assert.deepEqual(b.delays(),[]);
  assert.equal(b.local.getItem('quality'),'balanced');
  assert.equal(b.local.getItem(BYTES),null);
  assert.equal(b.local.getItem(READY),null);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, key, label, mount, one, unmount } from '../dom.mjs';
import {
  UpdatesModal, markSeenReleaseVersion, readSeenReleaseVersion, SEEN_RELEASE_STORAGE_KEY,
} from '../../../src/components/UpdatesModal.tsx';
import { audio } from '../../../src/engine/audio.ts';

const current = {
  version: 'v0.5.0', title: '春雷灯会', intro: '和伙伴去风铃街', date: '2026-12-15',
  sections: [
    { kind: 'added', label: '灯会', items: ['风铃街', '流萤桥'] },
    { kind: 'fixed', label: '修复', items: ['伙伴显示'] },
    { kind: 'improved', label: '改进', items: ['快捷栏'] },
  ],
};
const previous = {
  version: 'v0.4.13', title: '收服到家', date: '2026-12-14',
  sections: [{ kind: 'other', label: '以前的记录', items: ['旧版记录'] }],
};
const early = { version: '测试 / 1', title: '较早的岛屿', date: '2026-12-01', sections: [] };
const records = [current, previous, early];
const response = () => Response.json({ ok: true, latestVersion: current.version, releases: records });
const settle = () => act(async () => { await new Promise(resolve => setImmediate(resolve)); });
const link = () => one('a[aria-label="打开网页版完整公告"]');
const sheet = () => one('.isle-sheet');
const body = () => one('.isle-news');
const header = () => one('.isle-sheet h3').textContent;

function controls(t, request, props = {}) {
  const actions = [];
  const sounds = [];
  const fetch = t.mock.method(globalThis, 'fetch', request);
  t.mock.method(audio, 'playSfx', sound => sounds.push(sound));
  const host = document.createElement('section');
  document.body.appendChild(host);
  const change = mount(UpdatesModal, {
    onClose: () => actions.push('exit'), onOpenFeedback: () => actions.push('feedback'),
    onSeenVersion: version => actions.push(version), ...props,
  });
  return { host, change, actions, sounds, fetch };
}

function checkControls(mobile) {
  const active = label('知道啦');
  const secondary = label('意见信箱');
  assert.equal(active.type, 'button');
  assert.equal(secondary.textContent, mobile ? '反馈' : '意见信箱');
  assert.equal(link().textContent, mobile ? '网页版' : '打开网页版完整公告');
  assert.equal(link().target, '_blank');
  assert.equal(link().rel, 'noopener noreferrer');
  assert.equal(link().getAttribute('href'), '/updates#v0.5.0');
  assert.equal(sheet().tabIndex, 0);
  assert.equal(body().dataset.reader, String(mobile));
  assert.equal(one('.isle-sheet p').textContent, current.intro);
  assert.deepEqual(all('.isle-sheet summary').map(s => s.textContent), ['灯会 · 2 项', '修复 · 1 项', '改进 · 1 项']);
  assert.deepEqual(all('.isle-sheet li').map(li => li.textContent), ['风铃街','流萤桥','伙伴显示','快捷栏']);
}

test('loading the update sheet acknowledges only the newest version for the current listener', async t => {
  const pending = Promise.withResolvers();
  const { change, actions, fetch, sounds } = controls(t, () => pending.promise);
  assert.equal(one('[role=dialog]').ariaLabel, '更新公告');
  assert.match(body().textContent, /正在翻开公告板/);
  assert.equal(link().getAttribute('href'), '/updates');
  assert.equal(all('select,[role=tablist]').length, 0);
  assert.equal(readSeenReleaseVersion(), null);
  assert.equal(SEEN_RELEASE_STORAGE_KEY, 'snjlw_seen_release_v1');
  change({ onSeenVersion: version => actions.push('seen-' + version) });
  await act(async () => pending.resolve(response()));
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(fetch.mock.calls[0].arguments, ['/api/changelog', { credentials: 'same-origin' }]);
  assert.equal(header(), current.title);
  assert.equal(readSeenReleaseVersion(), current.version);
  assert.deepEqual(actions, ['seen-v0.5.0']);
  checkControls(false);
  assert.deepEqual(all('[role=tab]').map(e => [e.querySelector('strong').textContent, e.ariaSelected]), [
    ['v0.5.0 · 最新','true'], ['v0.4.13','false'], ['测试 / 1','false'],
  ]);
  sheet().scrollTop = 90;
  await click(all('[role=tab]')[1]);
  assert.equal(sounds.pop(), 'click');
  assert.equal(sheet().scrollTop, 0);
  assert.equal(header(), previous.title);
  assert.equal(all('.isle-sheet p').length, 0);
  assert.equal(one('[aria-selected=true] strong').textContent, previous.version);
  assert.equal(one('.isle-sheet li').textContent, '旧版记录');
  assert.equal(link().getAttribute('href'), '/updates#v0.4.13');
  await click(all('[role=tab]')[2]);
  assert.equal(header(), early.title);
  assert.equal(link().getAttribute('href'), '/updates#' + encodeURIComponent(early.version));
  link().addEventListener('click', event => event.preventDefault());
  await click(link());
  assert.equal(sounds.pop(), 'click');
  assert.equal(readSeenReleaseVersion(), current.version);
  await click(label('意见信箱'));
  await click(label('知道啦'));
  assert.deepEqual(actions, ['seen-v0.5.0','feedback','exit']);
});

test('switching between a narrow viewport and the stage keeps selection and restarts each sheet at the top', async t => {
  const { change, host, actions, fetch, sounds } = controls(t, async () => response());
  change({ viewport: host });
  await settle();
  assert.equal(host.contains(one('[role=dialog]')), true);
  assert.equal(all('#root [role=dialog]').length, 0);
  assert.equal(all('[role=tablist]').length, 0);
  checkControls(true);
  const picker = one('select.isle-field[aria-label="更新版本列表"]');
  assert.deepEqual([...picker.options].map(opt => [opt.value,opt.textContent]), [
    ['v0.5.0','v0.5.0 · 最新'],
    ['v0.4.13','v0.4.13'],
    ['测试 / 1','测试 / 1'],
  ]);
  assert.equal(picker.value, current.version);
  sheet().scrollTop = 220;
  act(() => {
    picker.value = previous.version;
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(sounds.pop(), 'click');
  assert.equal(header(), previous.title);
  assert.equal(sheet().scrollTop, 0);
  assert.equal(link().getAttribute('href'), '/updates#v0.4.13');
  change({ viewport: null });
  assert.equal(host.childElementCount, 0);
  assert.equal(one('[role=tab][aria-selected=true] strong').textContent, previous.version);
  await click(all('[role=tab]')[2]);
  change({ viewport: host });
  assert.equal(one('select.isle-field').value, early.version);
  assert.equal(header(), early.title);
  assert.equal(fetch.mock.callCount(), 1);
  await click(label('意见信箱'));
  assert.equal(actions.pop(), 'feedback');
  assert.equal(key('Escape'), true);
  assert.equal(actions.pop(), 'exit');
});

test('offline announcements can retry through HTTP failures and missing or empty lists', async t => {
  const answers = [new Response(null, { status: 503 }), new Error('offline'), Response.json({ releases: null })];
  const { actions, change } = controls(t, async () => {
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  }, { onOpenFeedback: undefined, onSeenVersion: undefined });
  await settle();
  assert.equal(all('[aria-label="意见信箱"]').length, 0);
  assert.match(body().textContent, /网络有点慢/);
  await click(label('重新加载'));
  await settle();
  assert.match(body().textContent, /重新加载/);
  await click(label('重新加载'));
  await settle();
  assert.match(body().textContent, /暂时还没有更新记录哦。/);
  assert.equal(actions.length, 0);
  assert.equal(readSeenReleaseVersion(), null);
  change({ viewport: document.body });
  assert.equal(all('select.isle-field,[role=tablist]').length, 0);
  await click(label('知道啦'));
  assert.equal(actions.pop(), 'exit');
});

for (const status of ['success','failure']) {
  test('a late ' + status + ' after closing cannot mark the bulletin as read', async t => {
    const pending = Promise.withResolvers();
    const { actions } = controls(t, () => pending.promise);
    unmount();
    await act(async () => {
      if (status === 'success') pending.resolve(response());
      else pending.reject(new Error('late'));
    });
    assert.equal(actions.length, 0);
    assert.equal(readSeenReleaseVersion(), null);
  });
}

test('non-persistent storage cannot prevent updates from opening', async t => {
  t.mock.method(Storage.prototype, 'getItem', () => { throw Error('private tab'); });
  t.mock.method(Storage.prototype, 'setItem', () => { throw Error('quota exhausted'); });
  assert.doesNotThrow(() => markSeenReleaseVersion('local-test'));
  assert.equal(readSeenReleaseVersion(), null);
  controls(t, async () => response(), { onSeenVersion: undefined });
  await settle();
  assert.equal(header(), current.title);
});

test('a failing acknowledgement can retry the list without discarding the player’s selection', async t => {
  let count = 0;
  controls(t, async () => response(), {
    onSeenVersion() { if (!count++) throw Error('observer no longer mounted'); },
  });
  await settle();
  assert.match(body().textContent, /重新加载/);
  await click(label('重新加载'));
  await settle();
  assert.equal(count, 2);
  assert.equal(header(), current.title);
  assert.equal(readSeenReleaseVersion(), current.version);
});

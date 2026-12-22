import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, input, key, mount, one, unmount } from '../dom.mjs';
import { choose, game, text, tick } from '../menus/kit.mjs';
import { ServerSelectScreen } from '../../../src/components/EntryScreens.tsx';

const channels = ['源深镇', '扇贝镇', '蓝星镇', '赛番市', '春雷市', '幼芽鹿', '嫩叶鹿', '花冠鹿'];

async function open(t, selectedServer, response) {
  const b = game(t);
  b.transport.mock.mockImplementation(async () => response());
  mount(ServerSelectScreen, { selectedServer, onConfirm: b.action('go'), onBack: b.action('back') });
  await tick();
  await tick();
  return b;
}

const current = () => one('.v2-ob-server-bar.is-selected .v2-ob-server-code').textContent;

test('channel heat shows live counts, selects matching initial server and confirms chosen channel', async t => {
  const counts = [0, 1, 5, 6, 15, 24, 59, 60];
  const stats = counts.map((onlineCount, i) => ({
    code: '000' + (i + 1), name: channels[i], fullName: '000' + (i + 1) + ' ' + channels[i],
    onlineCount, friendOnlineCount: 0,
  }));
  const b = await open(t, '蓝星镇', () => Response.json({ ok: true, totalOnline: 104, channels: stats }));
  assert.equal(current(), '0003');
  assert.equal(all('.v2-ob-server-bar').length, 8);
  assert.match(text(), /104 人在线/);
  assert.deepEqual(
    all('.v2-ob-server-stars').map(x => Number(x.ariaLabel.match(/\d+/)[0])),
    counts.map(v => v >= 60 ? 4 : v >= 24 ? 3 : v >= 6 ? 2 : 1),
  );
  await click(all('.v2-ob-server-bar')[4]);
  assert.equal(current(), '0005');
  assert.deepEqual(b.events, [['go', '0005 春雷市']]);
});

test('jump code validates server range and confirms valid numeric input', async t => {
  const b = await open(t, '0004', () => Promise.reject(Error('offline')));
  assert.equal(current(), '0004');
  const field = one('#v2-jump-code');
  assert.equal(field.maxLength, 4);
  assert.equal(field.inputMode, 'numeric');
  for (const invalid of ['0', '9', '2a']) {
    input(field, invalid);
    act(() => { one('form.v2-ob-jump').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    assert.match(text(), /请输入 1 到 8/);
  }
  assert.equal(b.events.length, 0);
  input(field, '6');
  act(() => { one('form.v2-ob-jump').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  assert.deepEqual(b.events, [['go', '0006 幼芽鹿']]);
});

test('offline fallback, quick enter and back/Escape remain available for retired server codes', async t => {
  const b = await open(t, '已合并的旧服', () => Response.json({ ok: true, channels: [], totalOnline: 66 }));
  assert.equal(current(), '0001');
  await choose('返回选角');
  assert.equal(key('Escape'), true);
  assert.deepEqual(b.events, [['back'], ['back']]);
  await choose('进入服务器');
  assert.deepEqual(b.events.at(-1), ['go', '0001 源深镇']);
  unmount();
  assert.equal(key('Escape'), false);
});

test('a delayed online status cannot update a hall that was closed', async t => {
  const response = Promise.withResolvers();
  const b = game(t);
  b.transport.mock.mockImplementation(() => response.promise);
  mount(ServerSelectScreen, { selectedServer: '0002', onConfirm: b.action('go'), onBack: b.action('back') });
  await tick();
  assert.equal(current(), '0002');
  unmount();
  await act(async () => { response.resolve(Response.json({ ok: true, channels: [], totalOnline: 8 })); });
  assert.equal(all('.srv-gh-stage').length, 0);
  assert.deepEqual(b.events, []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, clock, key, mount, one, unmount } from '../dom.mjs';
import { choose, text } from '../menus/kit.mjs';
import { FeedbackModal, parseArchaeologyAccount } from '../../../src/components/FeedbackModal.tsx';
import { audio } from '../../../src/engine/audio.ts';

const note = () => one('textarea[aria-label="信件内容"]');
const send = () => one('form button[type=submit]');
const screenshots = () => all('button[aria-label^="移除截图"]');
const flush = () => act(async () => { await new Promise(done => setImmediate(done)); });
function type(message) {
  const field = note();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, message);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function dispatch(type, data = {}, el = one('form')) {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), data);
  act(() => { el.dispatchEvent(event); });
  return event;
}
function composer(t, extra = {}) {
  const tick = clock(t);
  const requests = [], actions = [];
  const response = { current: () => Response.json({ ok: true }) };
  t.mock.method(audio, 'playSfx', s => actions.push(s));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/feedback');
    assert.equal(init.method, 'POST');
    requests.push(JSON.parse(init.body));
    return response.current();
  });
  const props = { draft: { current: null }, onClose: () => actions.push('close'), onSubmitted: () => actions.push('done'), ...extra };
  const open = () => mount(FeedbackModal, props);
  open();
  t.after(() => {
    const clear = all('button').find(b => b.textContent.trim() === '清空草稿');
    if (clear && !clear.disabled) click(clear);
    unmount();
  });
  return { tick, requests, actions, response, open };
}
function images(t) {
  const nativeImage = globalThis.Image;
  const nativeReader = globalThis.FileReader;
  const state = { width: 40, height: 40, canvas: true, hold: false, broken: false,
    sources: [], ops: [], quality: [], encoded: 'data:image/jpeg;base64,YQ==' };
  t.after(() => { globalThis.Image = nativeImage; globalThis.FileReader = nativeReader; });
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      state.sources.push(blob.name);
      this.result = blob.payload;
      const finish = () => { if (blob.io) this.onerror?.(); else this.onload?.(); };
      if (state.hold) state.ready = finish;
      else queueMicrotask(finish);
    }
  };
  globalThis.Image = class {
    set src(value) {
      this.naturalWidth = state.width;
      this.naturalHeight = state.height;
      queueMicrotask(() => { if (state.broken || !value) this.onerror?.(); else this.onload?.(); });
    }
  };
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', function (kind) {
    assert.equal(kind, '2d');
    if (!state.canvas) return null;
    return {
      fillRect(...rect) { state.ops.push(['fill', this.fillStyle, ...rect]); },
      drawImage(_image, ...rect) { state.ops.push(['draw', ...rect]); },
    };
  });
  t.mock.method(HTMLCanvasElement.prototype, 'toDataURL', function (mime, q) {
    state.quality.push([mime, q, this.width, this.height]);
    return typeof state.encoded === 'function' ? state.encoded(q) : state.encoded;
  });
  return state;
}
const picture = (name = '伙伴.png', overrides = {}) => ({ type: 'image/png', name, size: 6,
  payload: 'data:image/png;base64,YWJjZGVm', ...overrides });
const dropped = files => dispatch('drop', { dataTransfer: { types: ['Files'], files } });
const paste = (...files) => dispatch('paste', { clipboardData: {
  items: files.map(file => ({ kind: 'file', type: file?.type ?? 'image/png', getAsFile: () => file })),
} });
function attach(...files) {
  const el = one('input[type=file]');
  Object.defineProperty(el, 'files', { configurable: true, value: files });
  dispatch('change', {}, el);
}

test('drafts survive closing, categories and whitespace are preserved until a confirmed send', async t => {
  const info = { nickname: '云朵', quwanId: '70000080', currentMapId: 'home', mapName: '小屋', tutorialStep: 0 };
  const ui = composer(t, info);
  assert.equal(note().maxLength, 1000);
  assert.equal(send().disabled, true);
  assert.equal(one('.v2-kit-tabs button[aria-pressed=true]').textContent.trim(), '玩法建议');
  assert.deepEqual(all('.v2-kit-tabs button').map(r => r.textContent.trim()), ['画面遮挡', '遇到问题', '玩法建议', '夸夸岛主', '考古素材投稿']);
  type(' 字 ');
  assert.equal(send().disabled, true);
  dispatch('submit');
  assert.ok(text().includes('至少写 2 个字'));
  choose('遇到问题');
  assert.ok(!text().includes('至少写 2 个字'));
  type('  帮看看  ');
  choose('先存草稿');
  assert.ok(ui.actions.includes('close'));
  unmount(); ui.open();
  assert.equal(note().value, '  帮看看  ');
  assert.ok(text().includes('已恢复草稿'));
  assert.equal(one('.v2-kit-tabs button[aria-pressed=true]').textContent.trim(), '遇到问题');
  assert.equal(key('Enter', {}, note()), false);
  assert.equal(ui.requests.length, 0);
  const pending = Promise.withResolvers();
  ui.response.current = () => pending.promise;
  assert.equal(key('Enter', { metaKey: true }, note()), true);
  assert.equal(send().disabled, true);
  assert.equal(note().disabled, true);
  assert.ok(text().includes('正在投递明信片'));
  dispatch('submit');
  assert.equal(ui.requests.length, 1);
  const request = ui.requests[0];
  assert.equal(request.message, '帮看看');
  assert.equal(request.category, 'bug');
  assert.equal(request.viewport, window.innerWidth + 'x' + window.innerHeight);
  assert.deepEqual(request.images, []);
  assert.deepEqual([request.mapId, request.tutorialStep, request.nickname, request.quwanId], ['home', 0, info.nickname, info.quwanId]);
  await act(async () => { pending.resolve(Response.json({ ok: true })); });
  await flush();
  assert.equal(ui.actions.filter(x => x === 'done').length, 1);
  assert.ok(text().includes('岛主收好你的明信片啦'));
  choose('继续冒险');
  unmount(); ui.open();
  assert.equal(note().value, '');
  assert.equal(send().disabled, true);
  choose('先不寄了');
});

test('a rejected message can be edited and retried only after the server countdown expires', async t => {
  const ui = composer(t);
  type('海'.repeat(1001));
  dispatch('submit');
  assert.ok(text().includes('1000 字以内'));
  assert.equal(ui.requests.length, 0);
  type('继续');
  ui.response.current = () => Response.json({ error: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '2.1' } });
  assert.equal(key('Enter', { ctrlKey: true }, note()), true);
  await flush();
  assert.ok(text().includes('请等待 3 秒'));
  ui.tick(999); assert.ok(send().textContent.includes('3s'));
  ui.tick(1); assert.ok(send().textContent.includes('2s'));
  dispatch('submit');assert.equal(ui.requests.length, 1);
  ui.tick(1000); assert.ok(send().textContent.includes('1s'));
  ui.tick(1000); assert.equal(send().disabled, false);
  for (const [status, expected] of [[413, '截图总大小太大'], [400, '输入内容有误'], [500, '暂时没连上']]) {
    ui.response.current = () => Response.json({ error: 'ERROR', message: '输入内容有误' }, { status });
    click(send());await flush();
    assert.ok(text().includes(expected));
    assert.equal(note().value, '继续');
    assert.equal(send().disabled, false);
  }
  ui.response.current = () => Response.json({}, { status: 429 });
  click(send()); await flush();
  assert.ok(text().includes('请等待 15 秒'));
  assert.equal(ui.actions.filter(s => s === 'done').length, 0);
  choose('清空草稿');
});

test('paste, file selection and nested drop zones share one three-image budget and keep the original order', async t => {
  const ui = composer(t);
  const state = images(t);
  const f = one('input[type=file]');
  assert.ok(f.multiple);
  assert.equal(f.accept, 'image/png,image/jpeg,image/webp');
  const other = { type: 'text/plain', name: 'note.txt' };
  assert.equal(paste(null, other).defaultPrevented, false);
  assert.equal(paste(picture('  ')).defaultPrevented, true);
  await flush();
  assert.equal(screenshots().length, 1);
  const dataTransfer = { types: ['Files'] };
  for (const ev of ['dragenter','dragover','dragleave']) {
    assert.equal(dispatch(ev, { dataTransfer: { types: ['text/plain'] } }).defaultPrevented, false);
  }
  for (const ev of ['dragenter','dragenter','dragover','dragleave']) {
    assert.equal(dispatch(ev, { dataTransfer }).defaultPrevented, true);
  }
  assert.equal(dataTransfer.dropEffect, 'copy');
  assert.equal(dropped([other, picture('第二张.webp')]).defaultPrevented, true);
  await flush(); assert.ok(text().includes('已跳过非图片文件'));
  attach(picture('第三张.jpg'), picture('超额.png'));
  await flush();
  assert.equal(screenshots().length, 3);
  assert.ok(text().includes('已自动放入前 1 张'));
  assert.deepEqual(state.sources, ['  ', '第二张.webp', '第三张.jpg']);
  dropped([picture()]); await flush(); assert.ok(text().includes('最多附带 3 张截图'));
  choose('移除截图 2');
  assert.equal(screenshots().length, 2);
  click(send()); await flush();
  const [sent] = ui.requests;
  assert.equal(sent.message, '（附图反馈）');
  assert.deepEqual(sent.images.map(i => i.name), ['screenshot.jpg', '第三张.jpg']);
  assert.deepEqual([sent.mapId, sent.tutorialStep, sent.nickname, sent.quwanId], [null,null,null,null]);
});

test('the screenshot pipeline limits a long side to 1280, fills transparency, and only keeps a smaller encoding', async t => {
  const ui = composer(t);
  const state = images(t);
  state.width = 1920; state.height = 1080;
  attach(picture('场景.WeBP'));
  await flush();
  assert.deepEqual(state.quality, [['image/jpeg', 0.82, 1280, 720]]);
  assert.deepEqual(state.ops, [['fill','#FFFFFF',0,0,1280,720],['draw',0,0,1280,720]]);
  state.width = 1;state.height = 4096;
  state.encoded = () => 'data:image/jpeg;base64,' + 'YQ=='.repeat(10);
  attach(picture('细长.png')); await flush();
  assert.deepEqual(state.quality[1], ['image/jpeg', 0.82, 1, 1280]);
  click(send());await flush();
  assert.deepEqual(ui.requests[0].images, [
    { name: '场景.jpg', dataUrl: 'data:image/jpeg;base64,YQ==' },
    { name: '细长.png', dataUrl: picture().payload },
  ]);
});

test('rejected files never occupy a slot and overlapping attempts cannot replace an earlier decode', async t => {
  const ui = composer(t);
  const state = images(t);
  const other = { type: 'text/plain', name: 'note.txt' };
  dropped([other]); assert.ok(text().includes('请拖入 PNG'));
  for (const [bad, hint] of [
    [{ type: 'image/gif' }, '仅支持 PNG'], [{ payload: 'data:image/gif;base64,AA==' }, '仅支持 PNG'],
    [{ size: 15 * 1024 * 1024 + 1 }, '15MB'], [{ io: true }, 'read_failed'],
  ]) {
    attach(picture('测试.png', bad));await flush();
    assert.ok(text().includes(hint), hint);
    assert.equal(screenshots().length, 0);
  }
  state.broken = true;
  dropped([picture(), other]);await flush();
  assert.ok(text().includes('文件已损坏'));
  assert.ok(!text().includes('已跳过非图片'));
  state.broken = false;state.width = 0;
  attach(picture());await flush();assert.ok(text().includes('无法识别'));
  state.width = 4;state.hold = true;
  paste(picture('first.png'));paste(picture('second.png'));
  assert.ok(text().includes('上一批截图还在整理中'));
  assert.equal(send().disabled, true);
  await act(async () => { state.ready(); });
  assert.equal(screenshots().length, 1);
  choose('清空草稿');
  assert.equal(send().disabled, true);
  unmount();ui.open();
  assert.equal(screenshots().length, 0);
  assert.equal(ui.requests.length, 0);
});

test('draft attachment, message and topic are never transferred to a second owner', async t => {
  const original = { current: null };
  const ui = composer(t, { draft: original, quwanId: '70000031' });
  images(t);
  choose('画面遮挡');
  type('第一名训练师的草稿');
  paste(picture()); await flush();
  assert.equal(screenshots().length, 1);
  choose('先存草稿'); unmount();
  ui.open();
  assert.equal(note().value, '第一名训练师的草稿');
  assert.equal(screenshots().length, 1);
  unmount();
  mount(FeedbackModal, { draft: { current: null }, quwanId: '70000032', onClose() {} });
  assert.equal(note().value, '');
  assert.equal(screenshots().length, 0);
  assert.equal(send().disabled, true);
  assert.equal(one('.v2-kit-tabs button[aria-pressed=true]').textContent.trim(), '玩法建议');
  assert.equal(ui.requests.length, 0);
});

test('archaeology category shows original-edition guidance, auto-filled signed-in reward account, and preserves links/images', async t => {
  const info = { nickname: '十里', quwanId: '70000083', currentMapId: 'home', mapName: '小屋', tutorialStep: 6 };
  const ui = composer(t, info);
  images(t);
  assert.equal(document.querySelector('[data-archaeology-guide]'), null);

  choose('考古素材投稿');
  assert.equal(one('.v2-kit-tabs button[aria-pressed=true]').textContent.trim(), '考古素材投稿');
  const guide = one('[data-archaeology-guide="true"]');
  assert.ok(guide.textContent.includes('仅收原版《少年精灵王》考据资料'));
  assert.ok(guide.textContent.includes('暂不收原创魔改精灵'));
  assert.ok(guide.textContent.includes('发奖账号已自动带入'));
  assert.ok(guide.textContent.includes('十里'));
  assert.ok(guide.textContent.includes('70000083'));
  assert.ok(note().placeholder.includes('贴吧'));

  type('木目子原版技能表 https://tieba.baidu.com/p/12345');
  paste(picture('mumu.png'));
  await flush();
  assert.equal(screenshots().length, 1);

  click(send());
  await flush();
  assert.equal(ui.requests.length, 1);
  const sent = ui.requests[0];
  assert.equal(sent.category, 'archaeology');
  assert.equal(sent.message, '木目子原版技能表 https://tieba.baidu.com/p/12345');
  assert.equal(sent.quwanId, '70000083');
  assert.equal(sent.nickname, '十里');
  assert.equal(sent.images.length, 1);
});

test('guest archaeology submissions do not block when optional reward account is left blank', async t => {
  assert.deepEqual(parseArchaeologyAccount(''), { quwanId: null, nickname: null });
  assert.deepEqual(parseArchaeologyAccount('70001234'), { quwanId: '70001234', nickname: null });
  assert.deepEqual(parseArchaeologyAccount('老零（70001234）'), { quwanId: '70001234', nickname: '老零' });
  assert.deepEqual(parseArchaeologyAccount('趣丸号: 70001234 / 小奇点'), { quwanId: '70001234', nickname: '小奇点' });
  assert.deepEqual(parseArchaeologyAccount('奇点'), { quwanId: null, nickname: '奇点' });

  const uiEmpty = composer(t, { currentMapId: 'login', mapName: '账号登录 / 选择角色' });
  choose('考古素材投稿');
  const accountInput = one('input[aria-label="发奖趣丸号或昵称"]');
  assert.equal(accountInput.value, '');
  type('原版邦加拉帝立绘来源 https://tieba.baidu.com/p/8888');
  click(send());
  await flush();
  assert.equal(uiEmpty.requests.length, 1);
  assert.equal(uiEmpty.requests[0].category, 'archaeology');
  assert.equal(uiEmpty.requests[0].quwanId, null);
  assert.equal(uiEmpty.requests[0].nickname, null);
});

test('guest archaeology optional reward account preserves draft and submits parsed quwanId and nickname', async t => {
  const sharedDraft = { current: null };
  const uiFilled = composer(t, { draft: sharedDraft, currentMapId: 'login', mapName: '账号登录 / 选择角色' });
  choose('考古素材投稿');
  const field = one('input[aria-label="发奖趣丸号或昵称"]');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '老零 70009999');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  type('极英团凯原版截图说明');
  choose('先存草稿');
  unmount();
  uiFilled.open();
  assert.equal(one('input[aria-label="发奖趣丸号或昵称"]').value, '老零 70009999');
  assert.equal(note().value, '极英团凯原版截图说明');
  click(send());
  await flush();
  assert.equal(uiFilled.requests.length, 1);
  assert.equal(uiFilled.requests[0].category, 'archaeology');
  assert.equal(uiFilled.requests[0].quwanId, '70009999');
  assert.equal(uiFilled.requests[0].nickname, '老零');
});

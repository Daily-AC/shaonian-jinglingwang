import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, click, input, key, one } from '../dom.mjs';
import { PartyModal, SpriteStorageModal } from '../../../src/components/PartyModal.tsx';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { button, choose, demo, findButton, fresh, game, names, text } from './kit.mjs';

const slot = index => all('.party-hd-strip-slot')[index];
const ids = team => team.map(p => p.uid);
const entireRoster = save => ids([...save.party, ...save.storage]).sort();
const pet = (nickname, extra = {}) => ({
  ...createSpriteInstance('bobo', 8, { crownTarget: 2, isShiny: false }),
  nickname, ...extra,
});
function collection() {
  const save = demo();
  save.storage = [
    pet('小浪'), pet('星星', { isShiny:true }), pet('长辈', { level:100 }),
    pet('五叶', { crownGrade:5 }), pet('小舟'),
  ];
  return save;
}
const party = (ctx, props = {}) => ctx.open(PartyModal, {
  onOpenWorkshop:ctx.action('workshop'), onOpenEvWheel:ctx.action('wheel'),
  onRequestMegaEvo:ctx.action('mega'), ...props,
});

test('a starter stays protected even when the optional lock is off, and the final teammate cannot be deposited', async t => {
  const b = game(t, collection());
  b.open(SpriteStorageModal);
  const before = structuredClone(b.save);
  await click(slot(0));
  assert.equal(button('初始伙伴').disabled, true);
  assert.equal(button('受保护').disabled, true);
  await choose('满级/异色保护');
  assert.equal(button('受保护').disabled, true);
  await choose(/^小浪/);
  assert.equal(button('与 1 号位互换').disabled, true);
  assert.deepEqual(b.save, before);
  const last = b.save.party[2];
  await b.update(s => ({ ...s, party:[last], followUid:last.uid }));
  await click(slot(0));
  assert.ok(button('放入仓库').disabled);
  assert.equal(b.save.party.length, 1);
});

test('storage exchange, lead assignment, deposit and withdrawal keep every original identity exactly once', async t => {
  const b = game(t);
  b.open(SpriteStorageModal);
  const before = entireRoster(b.save);
  const incoming = b.save.storage.find(p => p.speciesId === 'diaodenggui').uid;
  const outgoing = b.save.party[2].uid;
  await click(slot(2));
  await choose(/^吊灯鬼/);
  assert.equal(findButton('一键入队'), undefined);
  await choose('与 3 号位互换');
  assert.equal(b.save.party[2].uid, incoming);
  assert.ok(ids(b.save.storage).includes(outgoing));
  await choose('设为首发');
  assert.equal(b.save.party[0].uid, incoming);
  assert.equal(b.save.followUid, incoming);
  await choose('放入仓库');
  assert.equal(b.save.party.length, 5);
  assert.equal(b.save.storage[0].uid, incoming);
  assert.equal(b.save.followUid, b.save.party[0].uid);
  await choose('一键入队');
  assert.equal(b.save.party.length, 6);
  assert.equal(b.save.party.at(-1).uid, incoming);
  assert.deepEqual(entireRoster(b.save), before);
  assert.equal(b.changes, 4);
});

test('a single release is explicit, cancellable and anchored to the selected identity', async t => {
  const b = game(t, collection());
  b.open(SpriteStorageModal);
  const before = structuredClone(b.save);
  const target = before.storage[0].uid;
  await choose(/^小浪/);
  await choose('爱心放生');
  assert.match(one('[data-role=release-confirm-text]').textContent, /小浪 Lv\.8.*不可找回/);
  await choose('取消');
  await choose('爱心放生');
  key('Escape');
  assert.equal(findButton('确认放生'), undefined);
  await choose('爱心放生');
  input(one('input'), '小舟');
  assert.equal(findButton('确认放生'), undefined);
  assert.deepEqual(b.save, before);
  input(one('input'), '');
  await choose(/^小浪/);
  await choose('爱心放生');
  await choose('确认放生');
  assert.deepEqual(b.save.party, before.party);
  assert.deepEqual(ids(b.save.storage), ids(before.storage).filter(id => id !== target));
  assert.equal(b.save.v3.releasedCount, (before.v3.releasedCount ?? 0) + 1);
  assert.equal(findButton('确认放生'), undefined);
  assert.match(b.toasts.at(-1), /放生.*小浪/);
});

test('bulk selection drops shiny, max-level and five-crown pets when the lock is restored', async t => {
  const b = game(t, collection());
  b.open(SpriteStorageModal);
  const before = structuredClone(b.save);
  await choose('批量放生');
  assert.equal(button('放生所选 (0)').disabled, true);
  for (const target of [/^星星/, /^长辈/, /^五叶/]) {
    await choose(target);
    assert.match(b.toasts.at(-1), /保护/);
    assert.ok(button('放生所选 (0)').disabled);
  }
  await choose('满级/异色保护');
  for (const name of [/^星星/, /^五叶/, /^长辈/, /^小浪/, /^小舟/]) await choose(name);
  assert.ok(button('放生所选 (5)'));
  await choose('满级/异色保护');
  await choose('放生所选 (2)');
  key('Escape');
  assert.equal(findButton('确认批量放生'), undefined);
  assert.deepEqual(b.save, before);
  await choose(/^小浪/);
  await choose('放生所选 (1)');
  await choose('确认批量放生');
  assert.deepEqual(ids(b.save.storage), ids(before.storage.slice(0,4)));
  assert.deepEqual(b.save.party, before.party);
  assert.equal(b.save.v3.releasedCount, (before.v3.releasedCount ?? 0) + 1);
  assert.equal(b.changes, 1);
});

test('release callbacks receive only confirmed identities still in storage', async t => {
  const b = game(t, collection());
  const released = [];
  b.open(SpriteStorageModal, { onReleasePet: id => released.push(id) });
  const target = b.save.storage[1];
  await choose('满级/异色保护');
  await choose(/^星星/);
  await choose('爱心放生');
  assert.match(text(), /高阶\/稀有伙伴/);
  await choose('确认放生');
  assert.deepEqual(released, [target.uid]);
  await choose('批量放生');
  await choose(/^小舟/);
  await choose('放生所选 (1)');
  await b.update(s => ({ ...s, storage:s.storage.slice(0,4) }));
  await choose('确认批量放生');
  assert.deepEqual(released, [target.uid]);
});

test('search, type, ordering and page controls update without editing the save', async t => {
  const start = collection();
  for (let i=0; i<14; i++) start.storage.push(pet('试炼' + i, { level:i+1 }));
  const b = game(t, start);
  b.open(SpriteStorageModal);
  assert.equal(all('.party-hd-store-card').length, 15);
  assert.equal(button('上一页').disabled, true);
  await choose('下一页');
  assert.equal(all('.party-hd-store-card').length, 4);
  assert.equal(button('下一页').disabled, true);
  await choose('上一页');
  for (const sort of ['战力','图鉴号','品阶','满级优先']) {
    await choose(sort);
    assert.ok(button(sort).classList.contains('is-active'));
  }
  input(one('input'), ' 小舟 ');
  assert.equal(all('.party-hd-store-card').length, 1);
  await choose('火');
  assert.equal(all('.party-hd-store-card').length, 0);
  await choose('重置筛选');
  assert.equal(one('input').value, '');
  assert.equal(all('.party-hd-store-card').length, 15);
  await choose('水');
  await choose('全部');
  assert.equal(b.changes, 0);
  await choose('返回背包');
  assert.deepEqual(b.events, [['close']]);
});

test('an appearance change is cosmetic and the lead switch retains the same six party records', async t => {
  const b = game(t);
  party(b);
  const original = structuredClone(b.save.party);
  await choose(/切换最高/);
  assert.equal(b.save.party[0].displaySpeciesId, 'huoxintu');
  assert.deepEqual({ ...b.save.party[0], displaySpeciesId:undefined }, original[0]);
  await choose(/切换最高/);
  assert.equal(b.save.party[0].displaySpeciesId, undefined);
  await choose(/点击觉醒/);
  assert.equal(b.events.at(-1)[0], 'mega');
  assert.equal(b.events.at(-1)[1].uid, original[0].uid);
  await choose('精灵能力');
  await choose('天赋修炼');
  await choose('努力转盘');
  assert.deepEqual(b.events.slice(-2), [['workshop','iv'],['wheel']]);
  await choose('明细条');
  await choose('雷达图');
  await click(slot(3));
  await choose(/设为跟随/);
  assert.deepEqual(ids(b.save.party), ids([original[3], ...original.slice(0,3), ...original.slice(4)]));
  assert.equal(b.save.followUid, original[3].uid);
  await choose('精灵技能');
  assert.ok(findButton('更换技能'));
  await choose('精灵资料');
  await choose(/打开精灵仓库/);
  assert.ok(one('[role=dialog][aria-label=精灵仓库]'));
  await choose('返回背包');
  assert.equal(all('[aria-label=精灵仓库][role=dialog]').length, 0);
});

test('party medicine consumes one item and heals only the selected companion, respecting max HP', async t => {
  const start = demo();
  start.party[1].hp = 21;
  const b = game(t, start);
  const initial = structuredClone(start);
  party(b, { initialTab:'feed', initialSelectedUid:start.party[1].uid });
  await choose('体力与 PP 恢复');
  await choose(/^初级恢复药/);
  assert.match(text(), /21→66/);
  await choose('使用');
  assert.equal(b.save.party[1].hp, 66);
  assert.equal(b.save.items.potion_small, initial.items.potion_small - 1);
  await choose('MAX');
  assert.match(text(), /66→164/);
  assert.match(text(), /消耗 ×3/);
  await choose(/^使用/);
  assert.equal(b.save.party[1].hp, 164);
  assert.equal(b.save.items.potion_small, initial.items.potion_small - 4);
  assert.deepEqual(b.save.party[0], initial.party[0]);
  await choose('收起道具窗口');
  await choose('全部精灵道具');
  await choose('下一页');
  assert.ok(names().some(name => name.includes('品质胶囊')));
  await choose('上一页');
  await choose('经验甜甜圈与大餐');
  await choose(/^小甜甜圈/);
  await choose('增加数量');
  await choose('减少数量');
  await choose('喂给它');
  assert.equal(b.save.items.donut_small, initial.items.donut_small - 1);
  assert.equal(b.save.party[1].exp, initial.party[1].exp + 400);
});

test('an empty first-day storage has no actionable release target', async t => {
  const b = game(t, fresh());
  b.open(SpriteStorageModal);
  assert.equal(all('.party-hd-store-card').length, 0);
  await choose('批量放生');
  assert.ok(button('放生所选 (0)').disabled);
  await choose('取消');
  assert.equal(findButton('确认放生'), undefined);
  assert.equal(b.changes, 0);
  assert.equal(b.transport.mock.callCount(), 0);
});

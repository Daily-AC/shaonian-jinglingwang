import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, key, mount, one, unmount } from '../dom.mjs';
import { button, choose } from '../menus/kit.mjs';
import { RewardCelebrationModal } from '../../../src/components/RewardCelebrationModal.tsx';

const sprite = { kind:'sprite', label:'火爆兔', speciesId:'huobaotu' };
const error = el => act(() => { el.dispatchEvent(new Event('error')); });

test('single and row rewards respect distinct names, rarity, no-amount labels and modal dismissal', async t => {
  const close = t.mock.fn();
  const next = mount(RewardCelebrationModal, { onClose:close, reward:{ entries:[sprite] } });
  const grid = () => one('.fux-reward-grid').className;
  assert.equal(one('[role=dialog]').ariaLabel, '恭喜获得！');
  assert.equal(one('.fux-reward-ribbon-text').textContent, '恭喜获得！');
  assert.equal(grid(), 'fux-reward-grid fux-reward-grid--single');
  assert.equal(one('.fux-reward-tile').className, 'fux-reward-tile fux-reward-tile--rare');
  assert.equal(all('.fux-reward-subtitle,.fux-reward-tile-amount,.fux-reward-tile-badge').length, 0);
  assert.equal(button('开心收下！').type, 'button');
  await click('.fux-reward-shell');
  assert.equal(close.mock.callCount(), 0);
  await click('.fux-reward-backdrop');
  assert.equal(close.mock.callCount(), 1);
  const entries = [{ kind:'pearls', label:'珍珠', amount:2500 }, { kind:'stamps', label:'邮票', amount:'×3' }];
  next({ reward:{ title:'小屋贺礼', subtitle:'已存入背包', ctaLabel:'收好', entries } });
  assert.equal(one('[role=dialog]').ariaLabel, '小屋贺礼');
  assert.equal(one('.fux-reward-subtitle').textContent, '已存入背包');
  assert.equal(grid(), 'fux-reward-grid fux-reward-grid--row');
  assert.deepEqual(all('.fux-reward-tile-amount').map(x => x.textContent), ['+2,500','×3']);
  next({ reward:{ entries:[...entries,{ kind:'misc', label:'星星', amount:null }], ctaLabel:'收好' } });
  assert.equal(grid(), 'fux-reward-grid fux-reward-grid--row');
  assert.equal(all('.fux-reward-tile-amount').length, 2);
  await choose('收好');
  assert.equal(close.mock.callCount(), 2);
});

test('award categories keep visual cues, stagger for up to 280 ms and permit optional identifiers', () => {
  const entries = [
    { kind:'pearls', label:'珍珠', amount:0 }, { kind:'stamps', label:'邮票', badge:'里程碑' },
    { kind:'vouchers', label:'重置券' }, { kind:'item', itemId:'potion_small', label:'药水', amount:'' },
    { kind:'costume', label:'新衣', rarity:'rare' }, { kind:'exp', label:'经验' },
    { kind:'ev', label:'努力' }, { kind:'title', label:'称号', rarity:'legend' },
    { kind:'misc', label:'自选' }, { kind:'item', label:'神秘道具' }, { kind:'sprite', label:'神秘伙伴' },
  ];
  mount(RewardCelebrationModal, { reward:{ entries }, onClose(){} });
  assert.equal(one('.fux-reward-grid').className, 'fux-reward-grid fux-reward-grid--multi');
  const tiles = all('.fux-reward-tile');
  assert.deepEqual(all('.fux-reward-tile-label').map(x => x.textContent), entries.map(e => e.label));
  assert.deepEqual(tiles.map(el => el.style.animationDelay), ['0ms','55ms','110ms','165ms','220ms','275ms', ...Array(5).fill('280ms')]);
  assert.equal(one('.fux-reward-tile-amount').textContent, '+0');
  assert.equal(all('.fux-reward-tile-amount').length, 1);
  expectRender(one('[role=dialog]'), 'b393b1368c6c29a5469f697118dd511e4b66e50c482e13153d08a04b9179979b', 'mixed milestone reward grid');
  assert.equal(one('.fux-reward-tile-badge').textContent, '里程碑');
  assert.ok(tiles[0].classList.contains('fux-reward-tile--normal'));
  assert.ok(tiles[4].classList.contains('fux-reward-tile--rare'));
  assert.ok(tiles[7].classList.contains('fux-reward-tile--legend'));
  const icons = all('.fux-reward-icon-well > *');
  assert.deepEqual(icons.map(node => Number(node.getAttribute('width'))), [36,34,34,40,38,34,34,34,32,32,32]);
  assert.ok(icons[0].querySelector('radialGradient') && icons[1].querySelector('rect'));
  assert.equal(icons[3].alt, '药水');
  assert.match(icons[4].src, /costume/);
  for (const [i, color] of [[2,'#FFD95E'],[5,'#7CE8FF'],[6,'#FF7A24'],[7,'#FFE14D'],[8,'#FFE066']]) {
    assert.equal(icons[i].querySelector('[fill]').getAttribute('fill'), color);
  }
});

test('a failed shiny image falls back once without changing the next reward', () => {
  const change = mount(RewardCelebrationModal, { onClose(){}, reward:{ entries:[{ ...sprite, isShiny:true }] } });
  const portrait = () => one('.fux-reward-sprite-img');
  const first = portrait();
  assert.equal(first.alt, '火爆兔');
  assert.equal(first.draggable, false);
  assert.match(first.src, /huobaotu_shiny\.png$/);
  assert.equal(first.style.filter, '');
  assert.ok(one('.fux-reward-tile').classList.contains('fux-reward-tile--legend'));
  error(first);
  const retry = portrait();
  assert.ok(!first.isConnected);
  assert.match(retry.src, /huobaotu\.png$/);
  error(retry);
  assert.ok(retry.isConnected);
  change({ reward:{ entries:[{ ...sprite, label:'小火', isShiny:true }] } });
  assert.ok(retry.isConnected, 'a new nickname keeps the already recovered image');
  assert.equal(retry.alt, '小火');
  change({ reward:{ entries:[sprite] } });
  assert.match(portrait().src, /huobaotu\.png$/);
  error(portrait());
  change({ reward:{ entries:[{ ...sprite, isShiny:true }] } });
  assert.match(portrait().src, /huobaotu\.png$/);
  change({ reward:{ entries:[{ ...sprite, speciesId:'kelebing', label:'可乐冰', isShiny:true }] } });
  assert.match(portrait().src, /kelebing_shiny\.png$/);
  change({ reward:{ entries:[{ ...sprite, speciesId:'bobo', isShiny:true }] } });
  error(portrait());
  assert.match(portrait().style.filter, /hue-rotate/);
});

test('confirm and cancel keys stop at the top dialog and unmount restores ordinary key handling', t => {
  const before = t.mock.fn(), after = t.mock.fn(), behind = t.mock.fn();
  document.addEventListener('keydown', behind);
  t.after(() => document.removeEventListener('keydown', behind));
  const change = mount(RewardCelebrationModal, { reward:{ entries:[sprite] }, onClose:before });
  assert.equal(key('ArrowRight', {}, document), false);
  assert.equal(behind.mock.callCount(), 1);
  assert.equal(before.mock.callCount(), 0);
  assert.equal(key('Enter', {}, document), true);
  change({ onClose:after });
  assert.equal(key(' ', {}, document), true);
  assert.equal(key('Escape', {}, document), true);
  assert.equal(behind.mock.callCount(), 1);
  assert.equal(before.mock.callCount(), 1);
  assert.equal(after.mock.callCount(), 2);
  unmount();
  assert.equal(key('Enter', {}, document), false);
  assert.equal(behind.mock.callCount(), 2);
});

test('reward kind wins over optional sprite and item metadata on a bundled gift', () => {
  const entries = [
    { kind:'item', label:'药水', itemId:'potion_small', speciesId:'huobaotu' },
    { kind:'costume', label:'新外套', itemId:'potion_small' },
  ];
  const change = mount(RewardCelebrationModal, { onClose(){}, reward:{ entries } });
  const [item, coat] = all('.fux-reward-icon-well img');
  assert.equal(item.alt, '药水');
  assert.match(coat.src, /costume/);
  assert.equal(all('.fux-reward-sprite-img').length, 0);
  change({ reward:{ entries:[{...entries[0],label:'初级恢复药'},entries[1]] } });
  assert.ok(item.isConnected);
  assert.equal(item.alt, '初级恢复药');
});

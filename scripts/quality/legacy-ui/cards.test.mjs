import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, click, h, mount, one } from '../dom.mjs';
import { button, choose, text } from '../menus/kit.mjs';
import {
  BagPickupToast, CreamItemSlot, CrownStrip, GhibliEmptySlot, GoldStatRow,
  IntimacyHearts, MailAlertEnvelopeButton, PearlDot, QualityCrowns, ShopDotCard, StampBadge,
} from '../../../src/components/FlashChrome.tsx';

test('empty slots have no action and the first real stack exposes count, selection and battle restriction', async t => {
  const picked=t.mock.fn();
  const update=mount(CreamItemSlot,{onClick:picked});
  assert.equal(one('.is-empty').getAttribute('aria-hidden'),'true');
  assert.equal(all('button').length,0);
  update({size:80,fluid:true});
  assert.equal(one('.is-fluid').style.width,'');
  update({fluid:false,itemId:'ball_normal',count:0,badge:'普通',battleOnly:true,selected:true});
  const slot=one('button');
  assert.equal(slot.ariaLabel,'ball_normal');
  assert.equal(slot.ariaPressed,'true');
  assert.equal(slot.style.width,'80px');
  assert.equal(one('img').width,54);
  assert.equal(one('.sn-cream-slot__battle-tag').title,'仅限战斗中使用');
  assert.equal(one('.sn-cream-slot__count').textContent,'×0');
  expectRender(slot, '9a9bd1d1aebbda131ec42f9a4cfb7e076411dd0de95d0aac73b8a61b2f33768a', 'battle item slot');
  await click(slot);
  update({title:'精灵球',alt:'球',iconSize:37,disabled:true,fluid:true,selected:false,count:undefined});
  assert.equal(slot.ariaLabel,'精灵球');
  assert.equal(slot.ariaPressed,null);
  assert.equal(one('img').width,37);
  assert.ok(slot.disabled && slot.classList.contains('is-fluid'));
  await click(slot);
  assert.equal(picked.mock.callCount(),1);
  update({itemId:undefined,title:undefined,children:'备用',badge:undefined,battleOnly:false});
  assert.equal(slot.ariaLabel,'球');
  assert.equal(slot.textContent,'备用');
  update({empty:false,children:null});
  assert.equal(slot.childElementCount,0);

  const empty=mount(GhibliEmptySlot);
  assert.equal(one('svg').getAttribute('aria-hidden'),'true');
  empty({dark:true,label:'这里还没有精灵',subLabel:'去公路试试'});
  assert.equal(one('.ghibli-empty-slot--dark').textContent,'这里还没有精灵去公路试试');
  empty({children:h('strong',null,'已离开')});
  assert.equal(one('strong').textContent,'已离开');
  assert.equal(all('svg').length,0);
});

test('a purchase cannot activate the outer card, and insufficient funds or a lock blocks it', async t => {
  const select=t.mock.fn(), buy=t.mock.fn();
  const patch=mount(ShopDotCard,{itemId:'ball_normal',name:'普通球',price:1500,onBuy:buy,onSelect:select});
  assert.equal(one('.sn-shop-dot-card__title').textContent,'普通球');
  assert.equal(one('.sn-shop-dot-card__price-label').textContent,'珍珠');
  assert.equal(one('.sn-shop-dot-card__price-box').textContent,'1,500');
  assert.equal(all('.sn-shop-dot-card__stock').length,0);
  assert.equal(one('img').width,54);
  await click('.sn-shop-dot-card__title');
  assert.equal(select.mock.callCount(),1);
  await choose('购买');
  assert.equal(select.mock.callCount(),1);
  assert.equal(buy.mock.callCount(),1);
  patch({currency:'stamps',canAfford:false,tag:'限量',description:'邮票兑换',stock:0});
  assert.equal(one('.sn-shop-dot-card').title,'邮票兑换');
  assert.equal(one('.sn-shop-dot-card__price-label').textContent,'邮票');
  assert.equal(one('.sn-shop-dot-card__stock').textContent,'剩余: 0');
  expectRender(one('.sn-shop-dot-card'), '607f731374ec1bb3e72f10adb15091985f276a026e63b33a3310ccb55e1b1cd7', 'unaffordable stamp offer');
  assert.ok(button('购买').disabled);
  await choose('购买');
  patch({currency:'honor',disabled:true,canAfford:true,buyLabel:'换取'});
  assert.ok(button('换取').disabled);
  assert.equal(one('.sn-shop-dot-card__price-label').textContent,'荣誉值');
  assert.ok(one('.sn-shop-dot-card__price-box path'));
  await choose('换取');
  assert.equal(buy.mock.callCount(),1);
  patch({priceLabel:'贝壳',priceIcon:h('i',null,'贝'),stockLabel:'配额',stock:'无限'});
  assert.equal(one('.sn-shop-dot-card__price-label').textContent,'贝壳');
  assert.equal(one('.sn-shop-dot-card__price-box i').textContent,'贝');
  assert.equal(one('.sn-shop-dot-card__stock').textContent,'配额: 无限');
});

test('pickup notices distinguish a bag, a full party transfer, quantities and custom rewards', () => {
  const patch=mount(BagPickupToast,{itemName:'珍珠'});
  assert.equal(one('[role=status]').getAttribute('aria-live'),'polite');
  assert.equal(one('.sn-pickup-toast__text').textContent,'珍珠 已放入背包！');
  assert.match(one('.sn-pickup-toast__bag').src,/icon_bag\.png$/);
  assert.equal(one('.sn-pickup-toast__slot svg').getAttribute('width'),'20');
  patch({itemId:'ball_great',itemName:'高级球',count:1});
  assert.equal(one('.sn-pickup-toast__text').textContent,'高级球 已放入背包！');
  assert.match(one('.sn-pickup-toast__slot img').src,/ball_great\.png$/);
  patch({iconSrc:'./assets/sprites/huoxintu.png',itemName:'火芯兔',count:2,destination:'warehouse'});
  assert.equal(one('.sn-pickup-toast__text').textContent,'2个 火芯兔 已放入精灵仓库！');
  assert.match(one('.sn-pickup-toast__slot img').src,/huoxintu\.png$/);
  assert.match(one('.sn-pickup-toast__bag').src,/icon_party\.png$/);
  expectRender(one('[role=status]'), '14baba962f494df1ad7a3764f8e5a36ff8d2f97b93adb01108d3d4f9697597e1', 'warehouse pickup');
  patch({message:'已领取'});
  assert.equal(one('.sn-pickup-toast__text').textContent,'已领取');
});

test('negative, neutral and positive stat differences retain their direction and level formatting', () => {
  const patch=mount(GoldStatRow,{label:'速度',value:42});
  assert.equal(text(),'速度42');
  patch({isLevel:true,delta:5});
  assert.equal(one('.is-level .sn-gold-stat-row__delta').textContent,'▲ +5');
  patch({isLevel:false,isNature:true,delta:-3});
  assert.equal(one('.is-nature .sn-gold-stat-row__delta').textContent,'▼ -3');
  patch({delta:0});
  assert.equal(all('.sn-gold-stat-row__delta').length,0);
});

test('five crowns and explicit shiny status agree, with separate gradients for each pet', () => {
  const update=mount(CrownStrip,{quality:0});
  const row=one('#root > span');
  assert.equal(row.ariaLabel,'1品');
  assert.equal(all('svg').length,5);
  assert.equal(all('circle').length,1);
  update({quality:2.6,showEmpty:false});
  assert.equal(all('svg').length,3);
  assert.equal(row.ariaLabel,'3品');
  update({quality:4,isShiny:true});
  assert.equal(row.ariaLabel,'5品 异色');
  assert.equal(all('svg').length,5);
  assert.equal(all('.sn-rainbow-crown').length,1);
  update({quality:6,max:6,isShiny:false});
  assert.equal(all('svg').length,6);
  assert.equal(row.ariaLabel,'6品 异色');
  assert.equal(all('.sn-rainbow-crown').length,1);
  update({quality:5,showEmpty:true,max:5});
  assert.equal(one('.sn-rainbow-crown circle').getAttribute('fill'),'#FFFFFF');
  expectRender(row, '2f87266262512e6906d108f01a4b5e54de6bcbd4b24ded02364e084fa38378ae', 'fifth crown gradient');
  mount(() => h('div',null,h(QualityCrowns,{grade:2}),h(QualityCrowns,{grade:5,size:20})));
  const ids=all('defs > *').map(node=>node.id);
  assert.equal(new Set(ids).size,ids.length);
  for(const path of all('svg path')){
    const fill=path.getAttribute('fill');
    if (fill.startsWith('url(')) assert.equal(document.getElementById(fill.slice(5,-1)).ownerSVGElement === path.ownerSVGElement,true);
  }
});

test('hearts count lit icons, and the unread badge caps at 99+ without losing the accessible count', async t => {
  const patch=mount(IntimacyHearts,{value:2});
  assert.equal(one('#root > span').ariaLabel,'亲密度 2/5');
  assert.equal(all('circle').length,2);
  assert.equal(all('svg').length,5);
  patch({max:3,value:0,size:19});
  assert.equal(all('svg').length,3);
  assert.equal(all('circle').length,0);
  mount(() => h('section',null,h(PearlDot),h(StampBadge)));
  assert.deepEqual(all('svg').map(el=>el.getAttribute('width')),['16','16']);
  const open=t.mock.fn();
  const change=mount(MailAlertEnvelopeButton,{unreadCount:99,placement:'home',onClick:open});
  assert.equal(one('.h13-mail-alert-badge').textContent,'99');
  change({unreadCount:100,placement:'overworld'});
  assert.equal(one('.h13-mail-alert-badge').textContent,'99+');
  const mail=button('精灵信箱，有 100 封未读新信');
  assert.ok(mail.classList.contains('h13-mail-alert-btn--overworld'));
  assert.match(mail.title,/100 封未读新信/);
  expectRender(mail, 'e4414ed1b44239c41cf1759a34427b99f46967d29a5d9d57a38045a79c5d1296', 'overflowing mailbox badge');
  await click(mail);
  assert.equal(open.mock.callCount(),1);
});

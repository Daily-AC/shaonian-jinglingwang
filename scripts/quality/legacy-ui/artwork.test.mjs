import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { act, all, h, mount, one } from '../dom.mjs';
import { configuredModule, moduleUrl } from '../media/load-router.mjs';
import {
  UI_ICONS, ITEM_ICONS, ItemSpriteIcon, UiIcon, resolveBattleSpriteImg, resolveHeroCostumeSprite, resolveHeroWalkFrame, shouldMirrorHeroWalkFrame,
} from '../../../src/components/FlashChrome.tsx';

const fail = img => act(() => { img.dispatchEvent(new Event('error')); });
const failAll = () => act(() => { for (const img of all('section img')) img.dispatchEvent(new Event('error')); });
const itemNames = [
  'ball_normal','ball_great','ball_ultra','ball_master','potion_small','potion_mid','potion_high',
  'pp_elixir','status_cure','donut_small','donut_mid','donut_large','quality_capsule','nature_tonic',
  'mega_core','iv_stone','ev_fruit','hotspring_egg_red','hotspring_egg_white','ev_reset_tonic',
  'restore_card','dish_levelup','egg_silver','egg_gold','dragon_orb',
];

test('costumes recognize both current names and earlier wardrobe aliases for each avatar', () => {
  for (const gender of ['boy','girl']) {
    const defaultPath = './assets/v2/onboarding/trainer_' + gender + '_v2.png';
    assert.ok(existsSync('public/' + defaultPath));
    for (const input of [null, undefined, '', 'starter_cap', 'unknown']) {
      assert.equal(resolveHeroCostumeSprite(gender,input), defaultPath);
    }
    for (const [outfit, names] of [
      ['duck',['cute_duck','duck','old-DUCK','legacy-ya']],
      ['cool',['cool_guy','cool','old-COOL','streetwear','shuai-2013']],
      ['knight',['sprite_knight','knight','old-KNIGHT','qishi-2013','dragon-rider']],
      ['penguin',['ice_penguin','penguin','old-PENGUIN','snowcoat','ice-pack']],
      ['king',['king_crown','king','old-KING','champion','crown-2014']],
    ]) {
      const path = './assets/npcs/costumes/' + gender + '_' + outfit + '.png';
      assert.ok(existsSync('public/' + path));
      for (const input of names) assert.equal(resolveHeroCostumeSprite(gender,input), path);
    }
    for (const direction of ['f','b']) for (const frame of ['idle','step1','step2']) {
      const mappedFrame = direction === 'b' && frame === 'step2' ? 'step1' : frame;
      const walkPath = resolveHeroWalkFrame(gender,direction,frame);
      assert.equal(walkPath,
        './assets/v2/overworld/hero_' + gender + '_v2_' + direction + '_' + mappedFrame + '.png');
      assert.ok(existsSync('public/' + walkPath), 'walk frame must exist on disk: ' + walkPath);
      assert.equal(shouldMirrorHeroWalkFrame(direction,frame), direction === 'b' && frame === 'step2');
    }
  }
});

test('low health uses a dedicated pose only where one exists, otherwise the normal appearance remains', () => {
  const known = ['youyalu','nenyelu','huaguanlu','caojingshou','huoxintu','huoweitu','huobaotu',
    'yanjingtu','boboxiong','bonaxiong','liebowang','shuijingxiong','xiaoshun','kelebing',
    'mandouxiongmao','feifeiwang','xialulu','liehunshou'];
  for (const id of known) {
    for (const shiny of [false,true]) {
      const custom = id === 'huobaotu' && shiny;
      const expected = './assets/sprites/' + id + (custom ? '_shiny_hurt.png' : '_hurt.png');
      assert.deepEqual(resolveBattleSpriteImg(id,'ordinary',shiny,'shiny',true),
        { src:expected, hasCustomHurt:true, useShinyFilter:shiny && !custom });
    }
  }
  for (const [id,low] of [['huobaotu',false],['bobo',true]]) {
    for (const [shiny,art,src,tint] of [[false,'alternate','base',false],[true,undefined,'base',true],
      [false,undefined,'base',false],[true,'alternate','alternate',false]]) {
      assert.deepEqual(resolveBattleSpriteImg(id,'base',shiny,art,low),
        {src,hasCustomHurt:false,useShinyFilter:tint});
    }
  }
});

test('all bag pictures keep a distinct, labeled vector fallback when the bundled image is missing', () => {
  assert.deepEqual(Object.keys(ITEM_ICONS).sort(), [...itemNames].sort());
  mount(() => h('section', null, ...itemNames.map(itemId => h(ItemSpriteIcon,{ key:itemId, itemId, alt:itemId }))));
  const images = all('section img');
  assert.equal(images.length,25);
  for (const [index,img] of images.entries()) {
    const path = './assets/items/' + itemNames[index] + '.png';
    assert.ok(existsSync('public/' + path));
    assert.equal(img.getAttribute('src'), path);
    assert.equal(img.draggable,false);
    assert.equal(img.width,48);
  }
  failAll();
  const icons = all('section svg[role=img]');
  assert.equal(icons.length,25);
  assert.deepEqual(icons.map(svg => svg.ariaLabel), itemNames);
  assert.equal(new Set(icons.map(svg => svg.innerHTML)).size,25);
  expectRender(one('section'), '96853f4f3ebb4cb339d907aa72175a14377329141369323d0a1d8e3afd5b8784', 'fallback item shapes and colors');
  assert.equal(all('section img').length,0);
  assert.deepEqual(icons.slice(0,4).map(svg=>svg.childElementCount), [5,6,6,6]);
});

test('HUD artwork falls back to the appropriate object and a later prop change retries the new source', () => {
  const update = mount(({ names }) => h('section',null,...names.map((name,i) =>
    h(UiIcon,{ key:i,name,alt:i ? name : '',className:'tile',shadow:i !== 0,style:{marginTop:3} }))),
    { names:Object.keys(UI_ICONS) });
  const images = all('img.tile');
  assert.equal(images.length,31);
  const paths = images.map(img=>img.getAttribute('src'));
  assert.equal(new Set(paths).size,31);
  assert.ok(paths.every(path=>path.startsWith('./assets/ui/') && existsSync('public/' + path)));
  assert.equal(images[0].width,36);
  expectRender(one('section'), '1e0b8267ffea2530a461fe351280f5106aebdeaf26b437007e288a925a54416f', 'bundled HUD artwork');
  assert.equal(images[0].style.filter,'');
  assert.match(images[1].style.filter,/drop-shadow/);
  failAll();
  const fallbacks = all('svg.tile');
  assert.equal(fallbacks.length,31);
  assert.equal(fallbacks[0].getAttribute('aria-hidden'),'true');
  assert.equal(fallbacks[0].style.marginTop,'3px');
  assert.equal(fallbacks[0].style.filter,'');
  assert.match(fallbacks[1].style.filter,/drop-shadow/);
  const artwork = ['battlePotion','feast','times','summon'].map(label=>one('[aria-label="' + label + '"]').innerHTML);
  assert.equal(new Set([fallbacks[0].innerHTML,...artwork]).size,5);
  expectRender(one('section'), '4e863de66eae5de9007e0902f7e468c33a7dd6b71325b9e23ca1ba6d05f05b65', 'HUD symbols after the final image error');
  update({names:['pokedex']});
  assert.equal(one('img.tile').getAttribute('src'),'./assets/ui/icon_pokedex.png');
});

test('both icon families preserve a local image retry before their SVG fallback', async () => {
  const route = moduleUrl('../../../src/utils/assetUrl.ts');
  await configuredModule(route,{ VITE_ASSET_MIRRORS:'proof|https://cdn.invalid' });
  const art = await configuredModule(moduleUrl('../../../src/components/FlashChrome.tsx'),{},
    { '../utils/assetUrl.ts':route });
  for (const [component,props,path] of [
    [art.UiIcon,{ name:'shop' },'ui/icon_shop.png'],
    [art.ItemSpriteIcon,{ itemId:'old_charm', glow:true },'items/old_charm.png'],
  ]) {
    const patch=mount(component, { ...props, size:39, className:'picture' });
    const img=one('img.picture');
    assert.equal(img.src,'https://cdn.invalid/' + path);
    fail(img);
    assert.equal(img.src,'http://127.0.0.1/assets/' + path);
    assert.ok(img.isConnected);
    fail(img);
    const svg=one('svg.picture');
    assert.equal(svg.getAttribute('width'),'39');
    assert.equal(svg.getAttribute('aria-hidden'),'true');
    if (props.glow) {
      assert.match(svg.style.filter,/6px/);
      patch({itemId:'pp_elixir',alt:'活力剂'});
      assert.equal(one('img.picture').alt,'活力剂');
    }
  }
});
